// ALIX COLLECT – Bankabgleich: ordnet Zahlungseingänge offenen Collect-Positionen zu
// und schließt bezahlte Fälle automatisch.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireFinanceAccess, sameFinanceCompany } from '../_shared/finance-access.ts';
import { z } from 'npm:zod@3';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const ALLOWED = ['Super Admin', 'Admin', 'Finance', 'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH'];

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const norm = (s: unknown) =>
  String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export async function handleA2(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const access = await requireFinanceAccess(req,corsHeaders,ALLOWED,true);
  if ('response' in access) return access.response;
  const admin = access.client;
  try {
    const parsed = z.object({days:z.number().int().min(1).max(365).optional()}).safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({error:parsed.error.flatten()},400);
    const days = parsed.data.days ?? 120;
    const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

    // 1. Zahlungseingänge laden (Gutschriften)
    const { data: txs, error: txErr } = await admin
      .from('bank_transactions')
      .select('id, tenant_id, booking_date, amount, currency, sender_receiver_name, purpose, invoice_number_hint, end_to_end_reference, customer_reference, is_return_debit, bank_import_id')
      .gte('booking_date', since)
      .gt('amount', 0)
      .or('is_return_debit.is.null,is_return_debit.eq.false')
      .order('booking_date', { ascending: false })
      .limit(2000);
    if (txErr) throw new Error(txErr.message);

    // Imports still under review are plain bank lines: they must not reduce or
    // close a case until accounting has released the import. A failed lookup stops the run.
    const { data: heldImports, error: heldErr } = await admin
      .from('bank_imports').select('id').eq('status', 'pruefung_erforderlich').limit(5000);
    if (heldErr) throw new Error(heldErr.message);
    const held = new Set((heldImports ?? []).map((i: any) => i.id));

    // 2. Bereits verarbeitete Transaktionen ausfiltern
    const { data: doneEvents } = await admin
      .from('collect_events')
      .select('meta')
      .eq('event_type', 'payment_matched')
      .limit(5000);
    const done = new Set(
      (doneEvents ?? []).map((e: any) => e?.meta?.bank_tx_id).filter(Boolean),
    );

    // 3. Offene Positionen laden
    const { data: items } = await admin
      .from('collect_case_items')
      .select('id, case_id, invoice_number, balance, currency')
      .gt('balance', 0)
      .limit(5000);
    const { data: cases } = await admin
      .from('collect_cases')
      .select('id, customer_name, status, tenant_id, currency')
      .neq('status', 'closed')
      .limit(3000);

    const byInvoice = new Map<string, any>();
    for (const it of items ?? []) {
      const key = norm(it.invoice_number);
      const parent = (cases ?? []).find((c: any) => c.id === it.case_id);
      if (key && parent) byInvoice.set(`${parent.tenant_id}|${it.currency}|${key}`, {...it,tenant_id:parent.tenant_id});
    }
    const caseByName = new Map<string, any>();
    for (const c of cases ?? []) {
      const key = norm(c.customer_name);
      if (key) caseByName.set(`${c.tenant_id}|${c.currency}|${key}`,c);
    }
    const itemsByCase = new Map<string, any[]>();
    for (const it of items ?? []) {
      const arr = itemsByCase.get(it.case_id) ?? [];
      arr.push(it);
      itemsByCase.set(it.case_id, arr);
    }

    let matched = 0;
    let unmatched = 0;
    let closed = 0;
    const touchedCases = new Set<string>();

    for (const tx of txs ?? []) {
      if (done.has(tx.id)) continue;
      if (tx.bank_import_id && held.has(tx.bank_import_id)) continue;

      const haystack = norm(`${tx.purpose ?? ''} ${tx.invoice_number_hint ?? ''} ${tx.end_to_end_reference ?? ''} ${tx.customer_reference ?? ''}`);
      let item: any = null;
      let confidence = 0;

      // a) Rechnungsnummer im Verwendungszweck
      for (const [compound, it] of byInvoice) {
        const key = compound.split('|').pop()!;
        if (sameFinanceCompany(tx,it) && key.length >= 5 && haystack.includes(key)) { item = it; confidence = 95; break; }
      }

      // b) Kundenname + exakter Betrag
      if (!item) {
        const payer = norm(tx.sender_receiver_name);
        if (payer.length >= 4) {
          for (const [compound, c] of caseByName) {
            if (!sameFinanceCompany(tx,c)) continue;
            const key = compound.split('|').pop()!;
            if (!key.includes(payer) && !payer.includes(key)) continue;
            const candidates = itemsByCase.get(c.id) ?? [];
            const exact = candidates.find((i) => i.currency === tx.currency && Math.abs(Number(i.balance) - Number(tx.amount)) < 0.01);
            if (exact) { item = exact; confidence = 80; break; }
          }
        }
      }

      if (!item) { unmatched++; continue; }

      const newBalance = Math.max(0, Number(item.balance) - Number(tx.amount));
      const {error:paymentError} = await admin.from('collect_case_items')
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq('id', item.id).select('id').single();
      if (paymentError) throw paymentError;
      item.balance = newBalance;

      const {error:eventError} = await admin.from('collect_events').insert({
        case_id: item.case_id,
        event_type: 'payment_matched',
        channel: 'bank',
        direction: 'inbound',
        subject: `Zahlungseingang ${Number(tx.amount).toFixed(2)} ${tx.currency ?? 'EUR'}`,
        body: `Rechnung ${item.invoice_number ?? '—'} · ${tx.sender_receiver_name ?? ''} · ${tx.purpose ?? ''}`.slice(0, 900),
        automated: true,
        occurred_at: tx.booking_date ? new Date(tx.booking_date).toISOString() : new Date().toISOString(),
        meta: { bank_tx_id: tx.id, amount: tx.amount, confidence, invoice_number: item.invoice_number },
      });

      if (eventError) throw eventError;
      matched++;
      touchedCases.add(item.case_id);
    }

    // 4. Betroffene Fälle neu berechnen
    for (const caseId of touchedCases) {
      const { data: rest } = await admin
        .from('collect_case_items')
        .select('balance, days_overdue, due_date')
        .eq('case_id', caseId);
      const open = (rest ?? []).reduce((a: number, r: any) => a + Number(r.balance ?? 0), 0);
      const overdue = (rest ?? [])
        .filter((r: any) => Number(r.days_overdue ?? 0) > 0)
        .reduce((a: number, r: any) => a + Number(r.balance ?? 0), 0);
      const maxDays = (rest ?? []).reduce((a: number, r: any) => Math.max(a, Number(r.days_overdue ?? 0)), 0);

      const patch: Record<string, unknown> = {
        open_amount: open,
        overdue_amount: overdue,
        max_days_overdue: open > 0 ? maxDays : 0,
        updated_at: new Date().toISOString(),
      };
      if (open <= 0.01) {
        patch.status = 'closed';
        patch.ampel = 'gruen';
        patch.next_action = null;
        patch.next_action_at = null;
        closed++;
        await admin.from('collect_events').insert({
          case_id: caseId,
          event_type: 'case_closed',
          channel: 'bank',
          subject: 'Fall automatisch geschlossen (vollständig bezahlt)',
          automated: true,
        });
        await admin.from('collect_tasks').update({ status: 'done' })
          .eq('case_id', caseId).neq('status', 'done');
      }
      const {error:caseError} = await admin.from('collect_cases').update(patch).eq('id', caseId).select('id').single();
      if (caseError) throw caseError;
    }

    return json({ success: true, checked: (txs ?? []).length, matched, unmatched, cases_updated: touchedCases.size, closed });
  } catch (e: any) {
    console.error('collect-bank-match error', e);
    return json({ error: e?.message ?? 'Unbekannter Fehler' }, 500);
  }
}
if (import.meta.main) Deno.serve(handleA2);
