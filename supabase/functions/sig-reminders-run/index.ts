// sig-reminders-run: läuft per Cron; verschickt Erinnerungen an offene Unterzeichner
// gemäß sig_reminder_rules (offsets_hours seit sent_at) und markiert abgelaufene Anfragen.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireJobAccess } from '../_shared/job-auth.ts';
import { escapeHtml, sendSystemMail } from '../_shared/system-mail.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  { const denied = await requireJobAccess(req, corsHeaders, []); if (denied) return denied; }
  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const now = Date.now();
  let expired = 0, reminders = 0;

  // 1) expire overdue
  const { data: overdue } = await admin.from('sig_requests')
    .select('id, document_id').lt('expires_at', new Date().toISOString())
    .in('status', ['versendet', 'geoeffnet', 'teilweise_signiert']);
  for (const r of overdue || []) {
    await admin.from('sig_requests').update({ status: 'abgelaufen' }).eq('id', r.id);
    await admin.from('sig_documents').update({ status: 'abgelaufen' }).eq('id', r.document_id);
    await admin.from('sig_audit_log').insert({ document_id: r.document_id, request_id: r.id, event: 'expired' });
    expired++;
  }

  // 2) reminders for open requests
  const { data: openReqs } = await admin.from('sig_requests')
    .select('id, document_id, sent_at, expires_at, token, status, sig_documents:document_id(document_type, title, id)')
    .in('status', ['versendet', 'geoeffnet', 'teilweise_signiert'])
    .not('sent_at', 'is', null);

  for (const r of openReqs || []) {
    const docType = (r as any).sig_documents?.document_type;
    if (!docType) continue;
    const { data: rule } = await admin.from('sig_reminder_rules')
      .select('offsets_hours, is_active').eq('document_type', docType).eq('is_active', true).maybeSingle();
    if (!rule?.offsets_hours?.length) continue;

    const sentMs = new Date(r.sent_at).getTime();
    const ageH = (now - sentMs) / 3600000;

    // Find highest matching offset that hasn't been sent yet
    const { data: sentRems } = await admin.from('sig_audit_log')
      .select('details').eq('request_id', r.id).eq('event', 'reminder_sent');
    const sentOffsets = new Set((sentRems || []).map((x: any) => x.details?.offset_hours).filter(Boolean));

    const dueOffsets = (rule.offsets_hours as number[]).filter((h) => ageH >= h && !sentOffsets.has(h));
    if (!dueOffsets.length) continue;
    const off = Math.max(...dueOffsets);

    const { data: openSigners } = await admin.from('sig_signers')
      .select('id, name, email').eq('request_id', r.id)
      .is('signed_at', null).is('declined_at', null);

    for (const s of openSigners || []) {
      if (!s.email) continue;
      const signUrl = `https://alixwork.de/sign-doc/${r.token}`;
      // Cron has no staff session and no 'sig-reminder' template exists; use the shared system sender once.
      const title = escapeHtml((r as any).sig_documents?.title || 'Ihr Dokument');
      const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
        <p>Guten Tag${s.name ? ` ${escapeHtml(s.name)}` : ''},</p>
        <p>wir möchten Sie freundlich daran erinnern, dass <strong>${title}</strong> noch auf Ihre Unterschrift wartet.</p>
        <p>Die Unterschrift ist bis zum <strong>${new Date(r.expires_at).toLocaleDateString('de-DE')}</strong> möglich.</p>
        <p style="margin:24px 0"><a href="${signUrl}" style="background:#000;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600">Jetzt unterschreiben</a></p>
        <p style="font-size:12px;color:#666"><a href="${signUrl}">${signUrl}</a></p>
        <p>Ihr Alix Lasers Team</p></div>`;
      if (await sendSystemMail({ to: s.email, subject: `Erinnerung: ${(r as any).sig_documents?.title || 'Dokument'} wartet auf Ihre Unterschrift`, html, from: 'Alix Lasers <noreply@alixwork.de>' })) reminders++;
    }
    await admin.from('sig_audit_log').insert({
      document_id: r.document_id, request_id: r.id, event: 'reminder_sent',
      details: { offset_hours: off, recipients: (openSigners || []).length },
    });
  }

  return new Response(JSON.stringify({ ok: true, expired, reminders }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
