import { RECURRING_OPERATIONAL } from '../_shared/invoice-duplicates.ts';
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireProcessAccess, financeRoles } from '../_shared/process-access.ts';
import { isIncomingPayment, payerKey, scoreInvoices, verifiedTenant } from './rules.ts';

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const access = await requireProcessAccess(req, corsHeaders, financeRoles);
  if ('response' in access) return access.response;
  const sb = access.client;
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  if (body?.area && !['EU', 'CH'].includes(body.area)) return new Response('Invalid area', { status: 400, headers: corsHeaders });
  const areas: ("EU" | "CH")[] = body?.area ? [body.area] : ["EU", "CH"];
  const summary: Record<string, unknown>[] = [];

  try {
    for (const area of areas) {
      let txQuery = sb
        .from("bank_transactions")
        .select("*")
        .eq("accounting_area", area)
        .eq("status", "offen")
        .eq("is_duplicate", false)
        .eq("is_return_debit", false)
        // Nur Zahlungseingänge: Ausgänge (Gebühren, Lieferanten, Erstattungen) sind nie Kundenzahlungen.
        .gt("amount", 0)
        .eq("transaction_type", "eingang")
        .order("booking_date", { ascending: false })
        .limit(500);
      if (!access.machine) txQuery = txQuery.in('tenant_id', access.tenantIds);
      const { data: txs, error: txError } = await txQuery;
      if (txError) throw txError;

      const list = (txs ?? []).filter(isIncomingPayment);
      if (!list.length) { summary.push({ area, geprueft: 0, vorschlaege: 0, verbucht: 0 }); continue; }

      const invCols =
        "id,tenant_id,invoice_number,reference_number,customer_id,customer_name,invoice_date,due_date,currency,total,balance,status,payment_status";
      const scopedTenants = [...new Set(list.map((tx: any) => tx.tenant_id).filter(Boolean))];
      const [stdRes, recRes] = await Promise.all([
        sb.from("zoho_invoices").select(invCols).eq("accounting_region", area).gt("balance", 0)
          .in('tenant_id', scopedTenants)
          .order("invoice_date", { ascending: false }).limit(3000),
        sb.from(RECURRING_OPERATIONAL).select(invCols).eq("accounting_region", area).gt("balance", 0)
          .in('tenant_id', scopedTenants)
          .order("invoice_date", { ascending: false }).limit(3000),
      ]);
      if (stdRes.error || recRes.error) throw stdRes.error ?? recRes.error;

      const invoices = [
        ...((stdRes.data ?? []) as any[]).map((i) => ({ ...i, __table: "zoho_invoices" })),
        ...((recRes.data ?? []) as any[]).map((i) => ({ ...i, __table: "zoho_recurring_invoices" })),
      ];

      const open = invoices.filter(
        (i: any) => !["void", "cancelled", "storniert"].includes(String(i.status ?? "").toLowerCase()),
      );


      const { data: rulesRows } = await sb.from("bank_match_rules").select("*").eq("accounting_area", area).limit(2000);
      const rules = new Map<string, any>();
      for (const r of rulesRows ?? []) rules.set((r as any).payer_key, r);

      const { data: accounts } = await sb.from("bank_accounts").select("*").eq("accounting_area", area).in('tenant_id', scopedTenants);
      const accMap = new Map<string, any>();
      for (const a of accounts ?? []) accMap.set((a as any).id, a);

      let vorschlaege = 0;
      let verbucht = 0;

      for (const tx of list as any[]) {
        // Ohne übereinstimmend belegte Gesellschaft von Bankkonto und Umsatz entsteht kein Vorschlag.
        if (!verifiedTenant(tx, accMap.get(tx.bank_account_id))) continue;
        const key = payerKey(tx);
        const rule = key ? rules.get(key) : null;
        const cands = scoreInvoices(tx, open, rule?.customer_id ?? null);
        if (!cands.length) continue;

        await sb.from("bank_transaction_matches").delete().eq("bank_transaction_id", tx.id).eq("status", "vorschlag");
        await sb.from("bank_transaction_matches").insert(
          cands.map((c) => ({
            bank_transaction_id: tx.id,
            customer_id: null,
            invoice_id: c.invoice.id,
            invoice_number: c.invoice.invoice_number,
            suggested_amount: Math.min(Number(tx.amount), Number(c.invoice.balance ?? 0)),
            matching_score: Math.round(c.score),
            matching_reasons: c.reasons,
            status: "vorschlag",
          })) as any,
        );
        vorschlaege++;

        const best = cands[0];
        await sb.from("bank_transactions").update({ matching_score: Math.round(best.score) } as any).eq("id", tx.id);

        // Existing matching is advisory only until verified account identity,
        // fresh feed and a fully tested atomic booking path are available.
        // Never zero an invoice after a failed/ignored allocation insert.

      }

      summary.push({ area, geprueft: list.length, vorschlaege, verbucht });
    }

    return new Response(JSON.stringify({ ok: true, mode: "shadow", booking_blocked: "Kontonachweis/Frische/atomare Buchungsabnahme erforderlich", summary }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String((e as Error)?.message ?? e) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
