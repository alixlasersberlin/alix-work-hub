// ALIX COLLECT – Mahnung versenden (E-Mail) + Protokollierung
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { claimDunning, finishDunning, sendExplicitlyRejected } from '../_shared/dunning-claim.ts';
import { assertCollectActionAllowed, assertBankDataFresh, CollectSecurityError, collectTenantAllowed, collectRegionAllowed, storedCollectRecipient } from '../_shared/collect-security.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const ALLOWED = ['Super Admin', 'Admin', 'Finance', 'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH'];

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
const esc = (s: string) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
const eur = (n: number, cur = 'EUR') =>
  new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(Number(n || 0));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const access = await requireCallerAccess(req, corsHeaders, ALLOWED);
    if ('response' in access) return access.response;
    const user = access.user;
    const authHeader = req.headers.get('Authorization') ?? '';
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    const body = await req.json().catch(() => ({}));
    const { case_id, stage_code, to_email, subject: subjOverride, body_html: htmlOverride, preview, attachments } = body as {
      case_id?: string; stage_code?: string; to_email?: string; subject?: string; body_html?: string; preview?: boolean;
      attachments?: { filename: string; content: string; contentType?: string }[];
    };
    if (!case_id) return json({ error: 'case_id erforderlich' }, 400);

    const { data: c } = await access.caller.from('collect_cases').select('*').eq('id', case_id).maybeSingle();
    if (!c) return json({ error: 'Fall nicht gefunden' }, 404);
    if (!collectTenantAllowed(c.tenant_id, access.tenants)) return json({ error: 'Fallfirma nicht bestätigt' }, 403);
    if (!collectRegionAllowed(access.roles, c.currency, c.country_code)) return json({ error: 'Kein Zugriff auf diesen Buchungskreis' }, 403);
    if (!preview) await assertBankDataFresh(admin);
    await assertCollectActionAllowed(admin, case_id);

    const code = stage_code ?? c.stage_code ?? 'pre_due';
    const { data: stage } = await admin.from('collect_stage_config').select('*').eq('code', code).maybeSingle();

    const { data: items } = await admin
      .from('collect_case_items')
      .select('invoice_number, invoice_date, due_date, balance, currency, days_overdue')
      .eq('case_id', case_id)
      .order('due_date', { ascending: true });

    const cur = c.currency || 'EUR';
    const rows = (items ?? []).map((i: any) => `
      <tr>
        <td style="padding:6px 8px;border-bottom:1px solid #eee">${esc(i.invoice_number ?? '–')}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee">${i.invoice_date ?? '–'}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee">${i.due_date ?? '–'}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${i.days_overdue ?? 0}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${eur(i.balance, i.currency || cur)}</td>
      </tr>`).join('');

    const totalDue = Number(c.open_amount ?? 0) + Number(c.fee_amount ?? 0) + Number(c.interest_amount ?? 0);
    const subject = (stage?.email_subject ?? `${stage?.label ?? 'Zahlungserinnerung'} – offene Posten`)
        .replace('{{kunde}}', c.customer_name ?? '');

    const intro = (stage?.email_body ?? 'wir möchten Sie freundlich an die unten aufgeführten offenen Posten erinnern.')
      .replace('{{kunde}}', c.customer_name ?? '');

    // Gleiche Brief-Optik wie beim Kontoauszug (Alix-Briefvorlage)
    const html = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:680px;margin:0 auto;color:#111;border:1px solid #ece5d3">
        <div style="background:#f3f0e8;padding:18px 24px;border-bottom:3px solid #c9a227">
          <div style="font-size:16px;font-weight:bold;color:#111">Alix Lasers GmbH</div>
          <div style="font-size:11px;color:#666">Zeppelin Straße 3 · 12529 Berlin- Schönefeld · Deutschland</div>
        </div>
        <div style="padding:24px">
          <h2 style="margin:0 0 12px;font-size:17px;color:#111">${esc(stage?.label ?? 'Zahlungserinnerung')}</h2>
          <p style="margin:0 0 4px;font-weight:bold">${esc(c.customer_name ?? '')}</p>
          <p style="margin:12px 0">Sehr geehrte Damen und Herren,</p>
          <p style="margin:0 0 12px">${esc(intro)}</p>
          <table style="border-collapse:collapse;width:100%;font-size:13px;margin:16px 0">
            <thead>
              <tr style="background:#f3f0e8">
                <th style="padding:8px;text-align:left">Rechnung</th>
                <th style="padding:8px;text-align:left">Datum</th>
                <th style="padding:8px;text-align:left">Fällig</th>
                <th style="padding:8px;text-align:right">Verzug</th>
                <th style="padding:8px;text-align:right">Offen</th>
              </tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="5" style="padding:8px">Keine offenen Positionen</td></tr>'}</tbody>
          </table>
          <table style="font-size:14px;margin-left:auto;background:#faf8f3;border:1px solid #ece5d3;padding:8px">
            <tr><td style="padding:2px 16px 2px 8px">Offene Posten</td><td style="text-align:right;padding-right:8px">${eur(c.open_amount, cur)}</td></tr>
            ${Number(c.fee_amount) > 0 ? `<tr><td style="padding:2px 16px 2px 8px">Mahngebühren</td><td style="text-align:right;padding-right:8px">${eur(c.fee_amount, cur)}</td></tr>` : ''}
            ${Number(c.interest_amount) > 0 ? `<tr><td style="padding:2px 16px 2px 8px">Verzugszinsen</td><td style="text-align:right;padding-right:8px">${eur(c.interest_amount, cur)}</td></tr>` : ''}
            <tr><td style="padding:6px 16px 6px 8px"><strong>Gesamtbetrag</strong></td><td style="text-align:right;padding-right:8px"><strong>${eur(totalDue, cur)}</strong></td></tr>
          </table>
          <p style="margin-top:16px">Bitte überweisen Sie den Gesamtbetrag auf folgendes Konto: Deutsche Bank, IBAN DE07 1007 0100 0142 6600 00, BIC DEUTDEBB101. Sollten sich Zahlungen mit diesem Schreiben überschnitten haben, betrachten Sie es bitte als gegenstandslos.</p>
          <p style="margin-top:16px">Mit freundlichen Grüßen<br/><strong>Alix Lasers Finance – Buchhaltung</strong></p>
        </div>
        <div style="background:#faf8f3;border-top:1px solid #ece5d3;padding:12px 24px;font-size:11px;color:#777">
          Alix Lasers GmbH · Zeppelin Straße 3 · 12529 Berlin- Schönefeld · Telefon +49 30 577 127 45 · service@alix-lasers.com<br/>
          Bankverbindung: Deutsche Bank · IBAN DE07 1007 0100 0142 6600 00 · BIC DEUTDEBB101
        </div>
      </div>`;

    if (preview) return json({ ok: true, subject, html });

    const recipient = storedCollectRecipient(to_email, c.customer_email);
    if (!recipient) return json({ error: 'Empfänger muss der gespeicherten Falladresse entsprechen' }, 403);

    const bcc = ['service@alix-lasers.com', 'k.trinh@alix-operation.de'];
    if (stage?.cc_management) bcc.push('rde@alix-lasers.com');

    const { error: intentError } = await admin.from('collect_events').insert({ case_id, event_type: 'email_requested', channel: 'email', actor: user.id, subject, meta: { to: recipient, stage: code } });
    if (intentError) return json({ error: 'Versandprotokoll nicht verfügbar; keine E-Mail gesendet' }, 503);
    await assertBankDataFresh(admin);
    await assertCollectActionAllowed(admin, case_id);
    // Reservierung vor dem Versand: je Fall, Stufe und Kanal höchstens ein Schreiben im Mindestabstand.
    const claim = await claimDunning(admin, { scope: 'collect_case', record: case_id, level: code, channel: 'email', automatic: false, actor: user.id,
      invoiceNumbers: (items ?? []).map((i: any) => i.invoice_number) });
    if (!claim.claimed) return json({ ok: false, error: claim.message }, claim.status);
    const mailRes = await fetch(`${SUPABASE_URL}/functions/v1/send-invoice-mail`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Content above is server-built after caller/case authorization, never request overrides.
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
      },
      body: JSON.stringify({
        to_email: recipient, to_name: c.customer_name, subject,
        body_html: html, body_text: subject, bcc, invoice_number: `collect-${code}`,
        attachments: Array.isArray(attachments) && attachments.length ? attachments : undefined,
      }),
    });
    const mailText = await mailRes.text();
    if (!mailRes.ok) {
      console.error('send-invoice-mail error', mailRes.status);
      if (sendExplicitlyRejected(mailRes.status)) await finishDunning(admin, claim.id, 'failed');
      return json({ ok: false, error: 'Versandergebnis nicht bestätigt; nicht automatisch erneut senden' }, 502);
    }
    console.log('send-invoice-mail accepted');
    await finishDunning(admin, claim.id, 'sent');

    await admin.from('collect_events').insert({
      case_id, event_type: 'email_sent', channel: 'email', direction: 'out', stage_code: code,
      subject, body: html, actor: user.id, actor_email: user.email ?? null, automated: false,
      meta: { to: recipient, bcc, attachments: (attachments ?? []).map((a) => a.filename) },
    });
    await admin.from('collect_cases').update({
      last_contact_at: new Date().toISOString(), stage_code: code, next_action: null, next_action_at: null,
    }).eq('id', case_id);

    return json({ ok: true, sent_to: recipient, subject });
  } catch (e: any) {
    if (e instanceof CollectSecurityError) return json({ error: e.message }, e.status);
    console.error('collect-send-dunning failed without confirmed result');
    return json({ ok: false, error: 'Versandergebnis nicht bestätigt; nicht automatisch erneut senden' }, 500);
  }
});
