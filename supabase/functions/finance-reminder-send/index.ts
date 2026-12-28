// Phase 3 Mahnwesen: sendet eine einzelne Mahnung als E-Mail. Aktualisiert
// finance_reminders.status -> "Versendet" und finance_accounts.reminder_level / last_reminder_at.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireProcessAccess, financeRoles, financeRegionAllowed } from '../_shared/process-access.ts';
import { assertCustomerActionAllowed, assertBankDataFresh, CollectSecurityError } from '../_shared/collect-security.ts';
import { draftStaleReason, normCurrency } from '../_shared/overdue-rules.ts';
import { claimDunning, finishDunning, sendExplicitlyRejected } from '../_shared/dunning-claim.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const access = await requireProcessAccess(req, corsHeaders, financeRoles);
  if ('response' in access) return access.response;
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  try {
    const { reminder_id } = await req.json();
    if (!reminder_id) {
      return new Response(JSON.stringify({ error: 'reminder_id required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    const { data: rem, error: remErr } = await access.client.from('finance_reminders').select('*').eq('id', reminder_id).maybeSingle();
    if (remErr || !rem) throw new Error(remErr?.message ?? 'Mahnung nicht gefunden');
    if (!access.machine && (!access.tenantIds.includes(rem.tenant_id) || !financeRegionAllowed(access.roles, rem.accounting_region))) return new Response(JSON.stringify({ error: 'Keine Berechtigung für Fallfirma oder Buchungskreis' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    await assertBankDataFresh(admin);
    await assertCustomerActionAllowed(admin, rem.customer_id);
    // Harte Mahnsperre: enthält die Mahnung eine abgegebene Rechnung, wird nichts versendet
    const { data: handed, error: handedErr } = await admin.rpc('finance_reminder_handover', { p_reminder_ids: [reminder_id] });
    if (handedErr) throw new Error('Abgabe-Kennzeichen nicht prüfbar');
    if (rem.status !== 'Versendet' && (handed ?? []).length > 0) {
      const partners = Array.from(new Set((handed as any[]).map((h) => String(h.handed_over_partner ?? '').trim() || ({ inkasso: 'Inkasso', anwalt: 'Anwalt', insolvenzverwalter: 'Insolvenzverwalter' } as Record<string, string>)[h.handed_over_to] || 'Dritte')));
      return new Response(JSON.stringify({ ok: false, error: `Forderung ist an ${partners.join(', ')} abgegeben` }), { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (rem.status === 'Versendet') {
      return new Response(JSON.stringify({ ok: true, already_sent: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    // Der überfällige Betrag wird nicht gespeichert: vor dem Versand zählt der Live-Stand der offenen Rechnungen.
    // Weicht der Entwurf davon ab, wird nichts versendet (Entwurf löschen und neu erzeugen).
    const currency = normCurrency(rem.currency);
    const { data: live, error: liveErr } = await admin.rpc('finance_overdue_by_customer', { p_customer_ids: [rem.customer_id] });
    if (liveErr) throw new Error('Aktueller überfälliger Betrag nicht prüfbar');
    const liveAmount = ((live ?? []) as { currency: string; overdue: number }[])
      .filter((r) => normCurrency(r.currency) === currency)
      .reduce((sum, r) => sum + Number(r.overdue ?? 0), 0);
    const stale = draftStaleReason({ amount: rem.amount, currency }, liveAmount);
    if (stale) {
      return new Response(JSON.stringify({ ok: false, error: `${stale}. Bitte den Entwurf löschen und die Mahn-Engine neu starten.` }), { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const { data: items } = await admin.from('finance_reminder_items').select('invoice_number, amount, due_date, days_overdue').eq('reminder_id', reminder_id);
    const { data: cust } = await admin.from('customers').select('id, company_name, contact_name, email').eq('id', rem.customer_id).maybeSingle();
    if (!cust?.email) throw new Error('Kunde hat keine E-Mail-Adresse');
    const { data: bank } = await admin.from('customer_bank_details').select('iban, bic, bank_name').eq('customer_id', rem.customer_id).maybeSingle();

    const fmtDate = (d: string | null) => d ? new Date(d).toLocaleDateString('de-DE') : '';

    const templateData = {
      customerName: cust.company_name || cust.contact_name || '',
      level: rem.level,
      currency,
      amount: Number(rem.amount),
      fee: Number(rem.fee),
      interest: Number(rem.interest),
      total: Number(rem.total),
      dueDate: fmtDate(rem.due_date),
      items: (items ?? []).map((i) => ({ ...i, due_date: fmtDate(i.due_date) })),
      iban: bank?.iban ?? null,
      bic: bank?.bic ?? null,
      bankName: bank?.bank_name ?? null,
    };


    // Forward to send-transactional-email using the caller JWT
    const { error: intentError } = await admin.from('audit_logs').insert({ user_id: access.userId, action: 'finance_reminder_send_requested', module: 'finance', record_id: rem.id, details: { customer_id: rem.customer_id, reminder_id: rem.id } });
    if (intentError) throw new Error('Versandprotokoll nicht verfügbar; keine E-Mail gesendet');
    await assertBankDataFresh(admin);
    await assertCustomerActionAllowed(admin, rem.customer_id);
    // Reservierung vor dem Versand: je Kunde, Währung und Mahnstufe höchstens eine Mahnung im Mindestabstand.
    const claim = await claimDunning(admin, { scope: 'finance_reminder', record: `${rem.customer_id}:${currency}`, level: rem.level ?? 0, channel: 'email',
      automatic: !!access.machine, actor: access.userId ?? null, invoiceNumbers: (items ?? []).map((i) => i.invoice_number) });
    if (!claim.claimed) return new Response(JSON.stringify({ ok: false, error: claim.message }), { status: claim.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    const sendRes = await fetch(`${SUPABASE_URL}/functions/v1/send-transactional-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader,
        ...(access.machine ? { 'x-cron-secret': Deno.env.get('CRON_SECRET') ?? '' } : {}),
        apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      },
      body: JSON.stringify({
        templateName: 'finance-reminder',
        recipientEmail: cust.email,
        idempotencyKey: `finance-reminder-${reminder_id}`,
        dunningClaimId: claim.id,
        templateData,
      }),
    });
    const sendBody = await sendRes.json().catch(() => ({}));
    if (!sendRes.ok) {
      if (sendExplicitlyRejected(sendRes.status)) await finishDunning(admin, claim.id, 'failed');
      throw new Error(`E-Mail-Versand fehlgeschlagen: ${sendRes.status} ${JSON.stringify(sendBody)}`);
    }
    await finishDunning(admin, claim.id, 'sent');

    // Update reminder + account
    await admin.from('finance_reminders').update({
      status: 'Versendet',
      sent_at: new Date().toISOString(),
      email_message_id: sendBody?.message_id ?? null,
    }).eq('id', reminder_id);

    await admin.from('finance_accounts').update({
      reminder_level: rem.level,
      last_reminder_at: new Date().toISOString(),
    }).eq('customer_id', rem.customer_id);

    return new Response(JSON.stringify({ ok: true, recipient: cust.email }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e instanceof CollectSecurityError ? e.message : 'Mahnung nicht ausgeführt oder Versandergebnis unbestätigt; nicht automatisch erneut senden' }), {
      status: e instanceof CollectSecurityError ? e.status : 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
