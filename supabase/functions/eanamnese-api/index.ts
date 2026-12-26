import '../_shared/global-bcc.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { machineAuthorized } from '../_shared/job-auth.ts';
import { preserveInvoicePdf, readInvoicePdf } from '../_shared/invoice-pdf-archive.ts';
import { pdfBase64 } from '../_shared/invoice-document-rules.ts';
import { FUNCTION_PATH, PRODUCTION_SOURCE, SANDBOX_SOURCE } from './contract.ts';
import { allContractIds, berlinDate, billingRun, prodSimulation, type BillingDeps, type Delivery, type Facts, type InvoiceInfo, type ProdContract, type ProdStore } from './prod.ts';
import { createInvoicePdf } from './pdf.ts';
import { KEYS, signRequest } from './auth.ts';
import { handle, type Deps } from './handler.ts';
import { createSelfservice, SELF as SELFSERVICE_PATH } from './selfservice/entry.ts';
import type { ContractState, Store } from './service.ts';

const db = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

function store(): Store {
  const client = db();
  const row = async (event: string, id: string) => {
    const { data, error } = await client.from('integration_logs').select('payload').eq('source', SANDBOX_SOURCE).eq('event', event).eq('external_id', id).maybeSingle();
    if (error) throw new Error('store_read_failed');
    return (data?.payload ?? null) as any;
  };
  return {
    getEvent: (id) => row('event', id),
    getBinding: (id) => row('binding', id),
    getContract: (id) => row('contract', id) as Promise<ContractState | null>,
    async commit(a) {
      const { data, error } = await client.rpc('ea_sandbox_commit', {
        p_event_id: a.event_id, p_event_hash: a.event_hash, p_studio_id: a.studio_id, p_customer_number: a.customer_number,
        p_contract_id: a.contract_id, p_expected_version: a.expected_version, p_contract: a.contract, p_result: a.result,
      });
      if (error || !data?.outcome) throw new Error('store_commit_failed');
      return data;
    },
  };
}

// ---- Produktion: Schalter, Kundenzuordnung, Vermerk, Rechnung, Versand ----
async function switches(client: any): Promise<{ notes_enabled: boolean; invoices_enabled: boolean; all_customers?: { notes: boolean; invoices: boolean } }> {
  const { data, error } = await client.from('app_settings').select('value').eq('key', 'eanamnese').maybeSingle();
  if (error) throw new Error('settings_read_failed');
  let v: any = null; try { v = data?.value ? JSON.parse(data.value) : null; } catch { v = null; }
  // Fehlende oder unlesbare Einstellung bedeutet: beide Schalter aus.
  const g = v?.all_customers && typeof v.all_customers === 'object' ? v.all_customers : null;
  return { notes_enabled: v?.notes_enabled === true, invoices_enabled: v?.invoices_enabled === true,
    all_customers: { notes: g?.notes === true, invoices: g?.invoices === true } };
}

function prodStore(client: any): ProdStore {
  const row = async (event: string, id: string) => {
    const { data, error } = await client.from('integration_logs').select('payload').eq('source', PRODUCTION_SOURCE).eq('event', event).eq('external_id', id).maybeSingle();
    if (error) throw new Error('store_read_failed');
    return (data?.payload ?? null) as any;
  };
  return {
    async facts(customerNumber) {
      const { data, error } = await client.rpc('ea_prod_lookup', { p_customer_number: customerNumber });
      if (error || !data?.status) throw new Error('lookup_failed');
      return data as Facts;
    },
    getEvent: (id) => row('event', id),
    getBinding: (id) => row('binding', id),
    getContract: (id) => row('contract', id) as Promise<ProdContract | null>,
    async commit(a) {
      const { data, error } = await client.rpc('ea_prod_commit', {
        p_event_id: a.event_id, p_event_hash: a.event_hash, p_studio_id: a.studio_id, p_customer_number: a.customer_number, p_customer_id: a.customer_id,
        p_contract_id: a.contract_id, p_expected_version: a.expected_version, p_contract: a.contract, p_result: a.result, p_note: a.note, p_write_note: a.write_note,
      });
      if (error || !data?.outcome) throw new Error('store_commit_failed');
      return data;
    },
    async invoice(contractId, month): Promise<InvoiceInfo | null> {
      const inv = await client.from('zoho_invoices').select('id, invoice_number').eq('source_system', 'internal').eq('zoho_invoice_id', `ea-${contractId}-${month}`).maybeSingle();
      if (inv.error) throw new Error('invoice_read_failed');
      if (!inv.data) return null;
      const log = await client.from('email_send_log').select('status').eq('template', MAIL_TEMPLATE).eq('source_id', `eanamnese-invoice-${inv.data.id}`).maybeSingle();
      if (log.error) throw new Error('delivery_read_failed');
      const st = log.data?.status;
      // Ein unbekannter Protokollstatus gilt als unklar und wird nie erneut versendet.
      return { invoice_id: inv.data.id, number: inv.data.invoice_number, delivery: !log.data ? 'not_sent' : st === 'sent' || st === 'sending' || st === 'failed' ? st : 'uncertain' };
    },
  };
}

const MAIL_TEMPLATE = 'eanamnese-invoice';
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const euro = (n: number) => Number(n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const dateDe = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

async function sendMail(payload: Record<string, unknown>, idempotencyKey: string): Promise<string> {
  const gateway = Deno.env.get('LOVABLE_API_KEY'); const resend = Deno.env.get('RESEND_API_KEY');
  if (!gateway || !resend) throw Object.assign(new Error('Versandkonfiguration fehlt'), { definite: true });
  let response: Response;
  try {
    response = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
      method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${gateway}`, 'X-Connection-Api-Key': resend, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    });
  } catch { throw Object.assign(new Error('Versand nicht bestätigt (Zeitüberschreitung)'), { definite: false }); }
  if (!response.ok) { await response.body?.cancel(); throw Object.assign(new Error(`Versand abgelehnt (${response.status})`), { definite: response.status < 500 }); }
  const accepted = await response.json().catch(() => ({}));
  if (!accepted?.id) throw Object.assign(new Error('Versandbestätigung fehlt'), { definite: false });
  return accepted.id as string;
}

/** Genau ein Versandvorgang je Rechnung; nur endgültig abgelehnte Versuche dürfen wiederholt werden. */
async function deliver(client: any, invoiceId: string): Promise<Delivery> {
  if (!(await switches(client)).invoices_enabled) return 'switched_off';
  const { data: inv, error } = await client.from('zoho_invoices').select('*').eq('id', invoiceId).maybeSingle();
  if (error || !inv || inv.source_system !== 'internal' || inv.raw_data?.created_from !== 'eanamnese') throw new Error('invoice_unavailable');
  const raw = inv.raw_data;
  const cust = await client.from('customers').select('email').eq('id', raw.customer_uuid).maybeSingle();
  if (cust.error) throw new Error('recipient_read_failed');
  const recipient = (cust.data?.email ?? '').trim();
  if (!EMAIL.test(recipient)) return 'no_recipient';
  const sourceId = `eanamnese-invoice-${inv.id}`;
  const line = raw.line_items?.[0] ?? {};
  const subject = `Ihre Rechnung ${inv.invoice_number} – eAnamnese ${String(raw.billing_month).slice(5)}/${String(raw.billing_month).slice(0, 4)}`;
  const text = `Guten Tag,\n\nanbei erhalten Sie Ihre Rechnung ${inv.invoice_number} vom ${dateDe(inv.invoice_date)} für ${line.name ?? 'eAnamnese'} (${line.description ?? ''}) über ${euro(Number(inv.total))} als PDF.\n\nBitte überweisen Sie den Betrag bis zum ${dateDe(inv.due_date)} unter Angabe der Rechnungsnummer.\n\nMit freundlichen Grüßen\nAlix Lasers Finance`;
  const meta = { invoice_id: inv.id, invoice_number: inv.invoice_number, contract_id: raw.contract_id, billing_month: raw.billing_month };

  // Nachträgliche Pause/Kündigung oder Preisänderung: eine ungesendete, nun abweichende Rechnung nicht blind versenden.
  const store = prodStore(client);
  const state = await store.getContract(raw.contract_id);
  if (!state) return 'switched_off';
  const facts = await store.facts(state.customer_number);
  if (facts.status !== 'matched' || !facts.invoices || facts.customer_id !== raw.customer_uuid) return 'switched_off';
  const current = prodSimulation(state.versions, raw.billing_month, facts);
  if (!current.billable || current.net_minor !== Math.round(Number(raw.subtotal) * 100) || current.tax_minor !== Math.round(Number(raw.tax_amount) * 100)
    || current.gross_minor !== Math.round(Number(inv.total) * 100) || current.period_start !== raw.period_start || current.period_end !== raw.period_end) return 'switched_off';
  const reserved = await client.rpc('ea_prod_reserve_mail', { p_invoice: inv.id, p_expected_version: state.version, p_recipient: recipient, p_subject: subject });
  if (reserved.error || !reserved.data?.outcome) throw new Error('mail_reservation_failed');
  if (reserved.data.outcome === 'already') return 'already';
  if (reserved.data.outcome !== 'reserved') return 'switched_off';
  const mark = (status: string, extra: Record<string, unknown> = {}) => client.from('email_send_log')
    .update({ status, ...(status === 'sent' ? { sent_at: new Date().toISOString() } : {}), ...extra }).eq('source_id', sourceId).eq('template', MAIL_TEMPLATE);
  let sendStarted = false;
  try {
    let pdf = await readInvoicePdf(client, 'zoho_invoices', inv.id);
    if (!pdf) {
      const bytes = await createInvoicePdf({
        number: inv.invoice_number, invoice_date: inv.invoice_date, due_date: inv.due_date, customer_name: inv.customer_name ?? '', customer_number: inv.customer_id ?? '',
        billing_address: inv.billing_address, line: { name: line.name ?? 'eAnamnese', description: line.description ?? '', quantity: Number(line.quantity) || undefined, unit: line.unit, rate: Number(line.rate) || undefined, sku: line.sku },
        net: Number(raw.subtotal), tax: Number(raw.tax_amount), gross: Number(inv.total),
      });
      pdf = await preserveInvoicePdf(client, 'zoho_invoices', inv.id, pdfBase64(bytes));
    }
    // Nach der PDF-Erstellung Sperren und Vertragsfassung erneut prüfen, noch bevor irgendeine Mail gesendet wird.
    const latest = await store.getContract(raw.contract_id);
    const release = await store.facts(state.customer_number);
    const custNow = await client.from('customers').select('email').eq('id', raw.customer_uuid).maybeSingle();
    if (!latest || latest.version !== state.version || release.status !== 'matched' || !release.invoices || !release.domestic
      || custNow.error || (custNow.data?.email ?? '').trim() !== recipient) {
      await mark('failed', { metadata: { ...meta, error: 'Freigabe, Vertragsfassung oder Empfänger verändert; kein Versand' } });
      return 'switched_off';
    }
    sendStarted = true;
    const id = await sendMail({
      from: 'Alix Lasers Finance <finance@alixwork.de>', to: [recipient], reply_to: 'buchhaltung@alix-operation.de', subject, text,
      attachments: [{ filename: `Rechnung_${inv.invoice_number}.pdf`, content: pdf, content_type: 'application/pdf' }],
    }, sourceId);
    const logged = await mark('sent', { provider_message_id: id });
    if (logged.error) throw new Error('Versand angenommen, Protokoll nicht bestätigt');
    return 'sent';
  } catch (e) {
    // Sobald der Mailaufruf begonnen hat, ist alles außer einer ausdrücklich endgültigen Ablehnung unklar.
    const definite = !sendStarted || (e as any)?.definite === true;
    await mark(definite ? 'failed' : 'uncertain', { metadata: { ...meta, error: e instanceof Error ? e.message.slice(0, 200) : 'Versand fehlgeschlagen' } });
    return definite ? 'failed' : 'uncertain';
  }
}

function billingDeps(client: any): BillingDeps {
  const store = prodStore(client);
  return {
    invoicesEnabled: async () => (await switches(client)).invoices_enabled,
    async contractIds(limit) {
      return allContractIds(async (offset, size) => {
        const { data, error } = await client.from('integration_logs').select('external_id').eq('source', PRODUCTION_SOURCE).eq('event', 'contract')
          .order('external_id').range(offset, offset + size - 1);
        if (error) throw new Error('contracts_read_failed');
        return (data ?? []).map((r: any) => r.external_id as string);
      }, limit);
    },
    getContract: store.getContract, facts: store.facts, invoice: store.invoice,
    async issue(a) {
      const { data, error } = await client.rpc('ea_prod_issue', {
        p_contract_id: a.contract_id, p_month: a.month, p_expected_version: a.expected_version, p_net_minor: a.net_minor, p_tax_minor: a.tax_minor,
        p_gross_minor: a.gross_minor, p_period_start: a.period_start, p_period_end: a.period_end, p_package: a.package,
        p_article_sku: a.article_sku, p_billable_days: a.billable_days,
      });
      if (error || !data?.outcome) throw new Error('issue_failed');
      return data;
    },
    deliver: (invoiceId) => deliver(client, invoiceId),
  };
}

function deps(): Deps {
  const client = db();
  return {
    production: { store: prodStore(client), switches: () => switches(client) },
    now: () => Math.floor(Date.now() / 1000),
    secret: (name) => Deno.env.get(name),
    async claimNonce(keyId, nonce) {
      const { data, error } = await client.rpc('ea_sandbox_nonce', { p_key_id: keyId, p_nonce: nonce });
      if (error) throw new Error('nonce_failed');
      return data === true;
    },
    store: store(),
    async log(entry) {
      await client.from('integration_logs').insert({ source: 'eanamnese:api', event: entry.event, status: entry.status, message: entry.message, external_id: entry.request_id });
    },
  };
}

// Interner Selbsttest: signiert mit dem hinterlegten Sandbox-Schlüssel echte HTTP-Aufrufe gegen diese Funktion.
// Er gibt nur Wahr/Falsch je Prüfung zurück, niemals Schlüssel oder Signaturen.
async function selfTest(suite: string): Promise<{ ok: boolean; configured: boolean; checks: Record<string, boolean>; observed?: Record<string, unknown> }> {
  const secret = Deno.env.get(KEYS['sandbox-v1'].secret);
  if (!secret || secret.length < 32) return { ok: false, configured: false, checks: {} };
  const origin = Deno.env.get('SUPABASE_URL')!;
  const run = crypto.randomUUID().slice(0, 8);
  const enc = new TextEncoder();
  type Opt = { key?: string; skew?: number; nonce?: string; tamper?: boolean; unsigned?: boolean; idem?: string };
  const call = async (method: string, rest: string, payload?: unknown, o: Opt = {}) => {
    const body = payload === undefined ? new Uint8Array() : enc.encode(JSON.stringify(payload));
    const timestamp = String(Math.floor(Date.now() / 1000) + (o.skew ?? 0));
    const nonce = o.nonce ?? crypto.randomUUID();
    const idempotencyKey = o.idem ?? ((payload as any)?.event_id ?? '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (!o.unsigned) {
      const signature = await signRequest(o.key ?? secret, { keyId: 'sandbox-v1', method, path: `${FUNCTION_PATH}${rest}`, timestamp, nonce, idempotencyKey, body });
      Object.assign(headers, { 'X-EAnamnese-Key-Id': 'sandbox-v1', 'X-EAnamnese-Timestamp': timestamp, 'X-EAnamnese-Nonce': nonce, 'X-EAnamnese-Signature': o.tamper ? signature.replace(/.$/, (c) => (c === '0' ? '1' : '0')) : signature });
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    }
    try {
      const res = await fetch(`${origin}${FUNCTION_PATH}${rest}`, { method, headers, body: method === 'GET' ? undefined : body });
      let data: any = null; try { data = await res.json(); } catch { /* ignore */ }
      return { status: res.status, data };
    } catch (e) {
      console.error('eAnamnese self-test call failed', method, rest.split('?')[0], e instanceof Error ? e.name : 'unknown');
      return { status: 0, data: null as any };
    }
  };
  const contract = (n: string, over: Record<string, unknown> = {}) => ({
    event_id: `selftest-${run}-${n}`, studio_id: `selftest-${run}-studio`, studio_name: 'Teststudio Selbsttest', alixwork_customer_number: 'TEST-ALIX-0001',
    contract_id: `selftest-${run}-contract`, contract_version: 1, modules: ['forms', 'consent'], package: { code: 'demo-standard', name: 'Testpaket' },
    monthly_price_minor: 4900, currency: 'EUR', price_basis: 'net', contract_start: '2027-01-01', status: 'active', effective_from: '2027-01-01', effective_end: null,
    billing: { tax_treatment: 'domestic_standard', vat_rate_basis_points: 1900, first_billing_month: '2027-01', invoice_day: 1, due_days: 14, free_until: null, free_period_confirmed: true, partial_month_policy: 'calendar_days' },
    ...over,
  });
  const noEffects = (d: any) => d?.effects?.customer_records_changed === false && d?.effects?.real_invoices_created === 0 && d?.effects?.customer_emails_sent === 0;
  const c: Record<string, boolean> = {};
  const sync = '/v1/sandbox/contracts/sync';
  const statusPath = `/v1/sandbox/contracts/selftest-${run}-contract/status`;

  if (suite === 'tariffs') {
    // Drei Standardtarife, Altvertrag und unbekanntes Paket – ausschließlich künstliche Sandbox-Verträge.
    const t = (n: string, over: Record<string, unknown>) => contract(`tariff-${n}`, { studio_id: `selftest-${run}-studio-${n}`, contract_id: `selftest-${run}-contract-${n}`, ...over });
    const cases: [string, Record<string, unknown>][] = [
      ['booking', { modules: ['booking'], package: { code: 'booking', name: 'Online Terminplaner Studio Plus' }, monthly_price_minor: 1995 }],
      ['anamnesis', { modules: ['anamnesis'], package: { code: 'anamnesis', name: 'eAnamnese Plus' }, monthly_price_minor: 1995 }],
      ['pro', { modules: ['booking', 'anamnesis'], package: { code: 'booking-anamnesis', name: 'PRO Paket' }, monthly_price_minor: 2995 }],
      ['legacy', { modules: ['booking', 'anamnesis'], package: { code: 'booking-anamnesis', name: 'Altvertrag' }, monthly_price_minor: 4900 }],
      ['unknown', { modules: ['booking'], package: { code: 'demo-standard', name: 'Testpaket' }, monthly_price_minor: 1995 }],
      ['mismatch', { modules: ['booking'], package: { code: 'booking-anamnesis', name: 'PRO Paket' }, monthly_price_minor: 2995 }],
    ];
    const r: Record<string, any> = {};
    for (const [n, over] of cases) r[n] = await call('POST', sync, t(n, over));
    const amounts = (x: any) => [x.data?.simulation?.net_minor, x.data?.simulation?.tax_minor, x.data?.simulation?.gross_minor].join('/');
    const art = (x: any) => `${x.data?.tariff?.kind}:${x.data?.tariff?.article_number ?? x.data?.tariff?.reason}`;
    c.booking_article_and_price = r.booking.status === 201 && art(r.booking) === 'standard:EA-TERM-PLUS' && amounts(r.booking) === '1995/379/2374';
    c.anamnesis_article_and_price = r.anamnesis.status === 201 && art(r.anamnesis) === 'standard:EA-ANAM-PLUS' && amounts(r.anamnesis) === '1995/379/2374';
    c.pro_single_article_not_doubled = r.pro.status === 201 && art(r.pro) === 'standard:EA-PRO' && amounts(r.pro) === '2995/569/3564';
    c.legacy_contract_keeps_price = r.legacy.status === 201 && art(r.legacy) === 'individual:CONFIRMED_CONTRACT_PRICE' && amounts(r.legacy) === '4900/931/5831';
    c.unknown_package_flagged = art(r.unknown) === 'blocked:PACKAGE_UNKNOWN';
    c.module_contradiction_flagged = art(r.mismatch) === 'blocked:PACKAGE_MODULES_MISMATCH';
    const again = await call('POST', sync, t('pro', cases[2][1]));
    c.repeat_replayed = again.status === 200 && again.data?.replayed === true && amounts(again) === '2995/569/3564';
    c.no_business_effects = [...Object.values(r), again].every((x) => noEffects(x.data));
    const observed = Object.fromEntries(Object.entries(r).map(([n, x]) => [n, { http_status: x.status, tariff: x.data?.tariff ?? null, net_minor: x.data?.simulation?.net_minor ?? null, tax_minor: x.data?.simulation?.tax_minor ?? null, gross_minor: x.data?.simulation?.gross_minor ?? null }]));
    const ok = Object.values(c).every(Boolean);
    await db().from('integration_logs').insert({ source: 'eanamnese:admin', event: 'self_test', external_id: `tariffs-${run}`, status: ok ? 'ok' : 'error', message: ok ? 'Sandbox-Tarifartikel bestätigt' : 'Sandbox-Tarifartikel nicht bestätigt', payload: { suite, checks: c, observed } });
    return { ok, configured: true, checks: c, observed };
  }

  if (suite === 'month-status') {
    const p = (n: string, version: number, over: Record<string, unknown> = {}) => contract(n, { monthly_price_minor: 3900, contract_version: version, ...over });
    const v1 = await call('POST',sync,p('month-1',1));
    const v2 = await call('POST',sync,p('month-2',2,{status:'paused',effective_from:'2027-02-01'}));
    const continued = p('month-3',3,{status:'active',effective_from:'2027-03-01'});
    const v3 = await call('POST',sync,continued);
    const feb = await call('GET',`${statusPath}?billing_month=2027-02`);
    const jan = await call('GET',`${statusPath}?billing_month=2027-01`);
    const before = await call('GET',`${statusPath}?billing_month=2026-12`);
    const repeats = await Promise.all([call('POST',sync,continued),call('POST',sync,continued)]);
    c.version_sequence = [v1.status,v2.status,v3.status].every(status => status === 201);
    c.full_pause_after_continuation = feb.status === 200 && feb.data?.simulation?.billable === false && feb.data?.simulation?.billable_days === 0 && feb.data?.simulation?.reason === 'PAUSED'
      && feb.data?.simulation?.simulated_status === 'paused' && feb.data?.billing?.simulated_status === 'paused' && feb.data?.invoice?.status === 'not_due' && feb.data?.simulation?.net_minor === null;
    c.full_month_unchanged = jan.data?.simulation?.billable_days === 31 && jan.data?.simulation?.net_minor === 3900 && jan.data?.simulation?.simulated_status === 'ready';
    c.before_start_not_billable = before.data?.simulation?.simulated_status === 'not_billable' && before.data?.simulation?.reason === 'BEFORE_CONTRACT_START';
    c.parallel_replays_unchanged = repeats.every(r => r.status === 200 && r.data?.replayed === true);
    const cancelled = await call('POST',sync,p('month-4',4,{status:'cancelled',effective_from:'2027-03-31',effective_end:'2027-03-31'}));
    const april = await call('GET',`${statusPath}?billing_month=2027-04`);
    c.after_cancellation_ended = cancelled.status === 201 && april.data?.simulation?.billable === false && april.data?.simulation?.simulated_status === 'ended' && april.data?.simulation?.reason === 'ENDED';
    const secondId = `selftest-${run}-partial`;
    const part = (n: string,version: number,over:Record<string,unknown>={})=>p(n,version,{contract_id:secondId,...over});
    await call('POST',sync,part('part-1',1));
    await call('POST',sync,part('part-2',2,{status:'paused',effective_from:'2027-02-10'}));
    await call('POST',sync,part('part-3',3,{status:'active',effective_from:'2027-02-20'}));
    const partial = await call('GET',`/v1/sandbox/contracts/${secondId}/status?billing_month=2027-02`);
    c.partial_pause_unchanged = partial.data?.simulation?.billable === true && partial.data?.simulation?.billable_days === 18 && partial.data?.simulation?.net_minor === 2507 && partial.data?.simulation?.simulated_status === 'ready';
    c.no_business_effects = [v1,v2,v3,feb,jan,before,april,partial,...repeats].every(r=>noEffects(r.data));
    const fields = (r: any) => ({ http_status:r.status, contract_status:r.data?.contract?.status, billable:r.data?.simulation?.billable, billable_days:r.data?.simulation?.billable_days,
      reason:r.data?.simulation?.reason, simulated_status:r.data?.simulation?.simulated_status, billing_status:r.data?.billing?.simulated_status, net_minor:r.data?.simulation?.net_minor, invoice_status:r.data?.invoice?.status });
    const observed = { february:fields(feb),january:fields(jan),before_start:fields(before),after_cancellation:fields(april),partial_february:fields(partial) };
    const ok=Object.values(c).every(Boolean);
    await db().from('integration_logs').insert({ source:'eanamnese:admin',event:'self_test',external_id:`month-status-${run}`,status:ok?'ok':'error',message:ok?'Sandbox-Monatsstatus bestätigt':'Sandbox-Monatsstatus nicht bestätigt',payload:{suite,checks:c,observed} });
    return {ok,configured:true,checks:c,observed};
  }

  if (suite !== 'lifecycle') {
  const unsigned = await call('GET', '/v1/sandbox/health', undefined, { unsigned: true });
  c.unsigned_rejected = unsigned.status === 401;
  c.wrong_key_rejected = (await call('GET', '/v1/sandbox/health', undefined, { key: 'x'.repeat(48) })).status === 401;
  c.tampered_signature_rejected = (await call('GET', '/v1/sandbox/health', undefined, { tamper: true })).status === 401;
  const expired = await call('GET', '/v1/sandbox/health', undefined, { skew: -900 });
  c.expired_timestamp_rejected = expired.status === 401 && expired.data?.error?.code === 'SIGNATURE_EXPIRED';
  const health = await call('GET', '/v1/sandbox/health');
  c.health_ok = health.status === 200 && health.data?.mode === 'sandbox' && health.data?.locks?.production_enabled === false && health.data?.locks?.live_customer_lookup === false;
  const nonce = crypto.randomUUID();
  const firstNonce = await call('GET', '/v1/sandbox/health', undefined, { nonce });
  const replayNonce = await call('GET', '/v1/sandbox/health', undefined, { nonce });
  c.replayed_nonce_rejected = firstNonce.status === 200 && replayNonce.status === 401 && replayNonce.data?.error?.code === 'REPLAY_REJECTED';
  const prod = await call('GET', '/v1/production/health');
  c.production_disabled = prod.status === 403 && prod.data?.error?.code === 'ENVIRONMENT_DISABLED';
  const prodSync = await call('POST', '/v1/production/contracts/sync', contract('prod'));
  c.production_sync_disabled = prodSync.status === 403 && prodSync.data?.error?.code === 'ENVIRONMENT_DISABLED';

  const racers = await Promise.all([call('POST', sync, contract('a')), call('POST', sync, contract('a')), call('POST', sync, contract('a'))]);
  c.parallel_same_event_single_effect = racers.filter((r) => r.status === 201).length === 1 && racers.filter((r) => r.status === 200 && r.data?.replayed === true).length === 2;
  const first = racers.find((r) => r.status === 201);
  c.sync_simulated = !!first && first.data?.note?.status === 'simulated' && first.data?.billing?.status === 'disabled' && first.data?.invoice?.status === 'not_created'
    && first.data?.delivery?.status === 'not_sent' && first.data?.simulation?.gross_minor === 5831 && first.data?.simulation?.due_date === '2027-01-15' && noEffects(first.data);
  const again = await call('POST', sync, contract('a'));
  c.repeat_replayed = again.status === 200 && again.data?.replayed === true && again.data?.simulation?.gross_minor === 5831;
  const conflict = await call('POST', sync, contract('a', { monthly_price_minor: 5900 }));
  c.same_event_other_price_conflict = conflict.status === 409 && conflict.data?.error?.code === 'IDEMPOTENCY_CONFLICT';
  const sameVersion = await call('POST', sync, contract('b', { monthly_price_minor: 5900 }));
  c.same_version_other_content_conflict = sameVersion.status === 409 && sameVersion.data?.error?.code === 'VERSION_CONFLICT';
  const badIdem = await call('POST', sync, contract('c'), { idem: 'other-key' });
  c.idempotency_key_must_match = badIdem.status === 400;
  const unknown = await call('POST', sync, contract('d', { alixwork_customer_number: 'TEST-ALIX-9999', contract_id: `selftest-${run}-x1`, studio_id: `selftest-${run}-s1` }));
  c.unknown_customer_no_effect = unknown.status === 404 && unknown.data?.error?.code === 'CUSTOMER_UNKNOWN' && noEffects(unknown.data);
  const ambiguous = await call('POST', sync, contract('e', { alixwork_customer_number: 'TEST-ALIX-AMBIGUOUS', contract_id: `selftest-${run}-x2`, studio_id: `selftest-${run}-s2` }));
  c.ambiguous_customer_no_effect = ambiguous.status === 409 && ambiguous.data?.error?.code === 'CUSTOMER_AMBIGUOUS';
  const notAuthorized = await call('POST', sync, contract('f', { alixwork_customer_number: 'TEST-ALIX-UNAUTHORIZED', contract_id: `selftest-${run}-x3`, studio_id: `selftest-${run}-s3` }));
  c.unauthorized_customer_rejected = notAuthorized.status === 403 && notAuthorized.data?.error?.code === 'CUSTOMER_NOT_AUTHORIZED';
  const rebind = await call('POST', sync, contract('g', { alixwork_customer_number: 'TEST-ALIX-0002', contract_id: `selftest-${run}-x4` }));
  c.studio_rebinding_rejected = rebind.status === 409 && rebind.data?.error?.code === 'CUSTOMER_BINDING_CONFLICT';
  const forbidden = await call('POST', sync, { ...contract('h'), patient_name: 'x' });
  c.health_data_rejected = forbidden.status === 400 && forbidden.data?.error?.code === 'FORBIDDEN_DATA';
  const missing = await call('GET', `/v1/sandbox/contracts/selftest-${run}-x1/status`);
  c.rejected_sync_left_no_contract = missing.status === 404 && missing.data?.error?.code === 'CONTRACT_NOT_FOUND';
  const status = await call('GET', `${statusPath}?billing_month=2027-01`);
  c.status_read = status.status === 200 && status.data?.contract?.version === 1 && status.data?.invoice?.status === 'not_created' && status.data?.simulation?.net_minor === 4900 && noEffects(status.data);
  const cancel = await call('POST', sync, contract('i', { contract_version: 2, status: 'cancelled', effective_from: '2027-02-10', effective_end: '2027-02-10' }));
  const feb = await call('GET', `${statusPath}?billing_month=2027-02`);
  const mar = await call('GET', `${statusPath}?billing_month=2027-03`);
  c.cancellation_prorated_and_ended = cancel.status === 201 && cancel.data?.note?.action === 'updated' && feb.data?.simulation?.billable_days === 10 && feb.data?.simulation?.net_minor === 1750
    && mar.data?.simulation?.billable === false && mar.data?.simulation?.reason === 'ENDED' && mar.data?.invoice?.status === 'not_due';
  const stale = await call('POST', sync, contract('j'));
  c.older_version_rejected = stale.status === 409 && stale.data?.error?.code === 'VERSION_CONFLICT';

  }
  if (suite !== 'core') {
  // Zweiter künstlicher Vertrag: Preisversion, Pause, Fortsetzung, Kündigung.
  const id2 = `selftest-${run}-contract2`;
  const second = (n: string, version: number, over: Record<string, unknown> = {}) => contract(n, { contract_id: id2, contract_version: version, ...over });
  const month = async (m: string) => (await call('GET', `/v1/sandbox/contracts/${id2}/status?billing_month=${m}`)).data;
  const v1 = await call('POST', sync, second('k', 1));
  const midMonth = await call('POST', sync, second('l', 2, { monthly_price_minor: 5900, effective_from: '2027-03-15' }));
  c.price_change_mid_month_requires_review = v1.status === 201 && midMonth.status === 422 && midMonth.data?.error?.code === 'CHANGE_REQUIRES_REVIEW';
  const v2 = await call('POST', sync, second('m', 2, { monthly_price_minor: 5900, effective_from: '2027-03-01' }));
  const [febOld, marNew] = await Promise.all([month('2027-02'), month('2027-03')]);
  c.price_version_from_month_start = v2.status === 201 && febOld?.simulation?.net_minor === 4900 && marNew?.simulation?.net_minor === 5900
    && marNew?.simulation?.price_version === 2 && marNew?.simulation?.gross_minor === 7021;
  const gap = await call('POST', sync, second('n', 4, { monthly_price_minor: 5900, status: 'paused', effective_from: '2027-04-15' }));
  c.version_gap_rejected = gap.status === 422 && gap.data?.error?.code === 'CHANGE_REQUIRES_REVIEW';
  const pause = await call('POST', sync, second('o', 3, { monthly_price_minor: 5900, status: 'paused', effective_from: '2027-04-15' }));
  const [aprPaused, mayPaused] = await Promise.all([month('2027-04'), month('2027-05')]);
  c.pause_stops_billing = pause.status === 201 && aprPaused?.simulation?.billable_days === 14 && aprPaused?.simulation?.period_end === '2027-04-14' && aprPaused?.simulation?.net_minor === 2753
    && mayPaused?.simulation?.billable === false && mayPaused?.simulation?.reason === 'PAUSED' && mayPaused?.invoice?.status === 'not_due';
  const resume = await call('POST', sync, second('p', 4, { monthly_price_minor: 5900, status: 'active', effective_from: '2027-05-15' }));
  const [aprAfter, mayAfter, junAfter] = await Promise.all([month('2027-04'), month('2027-05'), month('2027-06')]);
  c.resume_keeps_pause_unbilled = resume.status === 201 && aprAfter?.simulation?.billable_days === 14 && mayAfter?.simulation?.billable_days === 17 && mayAfter?.simulation?.period_start === '2027-05-15'
    && mayAfter?.simulation?.invoice_date === '2027-05-15' && mayAfter?.simulation?.due_date === '2027-05-29' && mayAfter?.simulation?.net_minor === 3235 && junAfter?.simulation?.net_minor === 5900;
  const end = await call('POST', sync, second('q', 5, { monthly_price_minor: 5900, status: 'cancelled', effective_from: '2027-06-30', effective_end: '2027-06-30' }));
  const [aprEnd, junEnd, julEnd] = await Promise.all([month('2027-04'), month('2027-06'), month('2027-07')]);
  c.cancel_after_pause_and_resume = end.status === 201 && aprEnd?.simulation?.billable_days === 14 && junEnd?.simulation?.billable_days === 30 && junEnd?.simulation?.net_minor === 5900
    && julEnd?.simulation?.billable === false && julEnd?.simulation?.reason === 'ENDED' && noEffects(julEnd);
  const endReplay = await call('POST', sync, second('q', 5, { monthly_price_minor: 5900, status: 'cancelled', effective_from: '2027-06-30', effective_end: '2027-06-30' }));
  c.version_event_replayed = endReplay.status === 200 && endReplay.data?.replayed === true;

  }
  const ok = Object.values(c).length > 0 && Object.values(c).every(Boolean);
  await db().from('integration_logs').insert({ source: 'eanamnese:admin', event: 'self_test', external_id: `selftest-${run}`, status: ok ? 'ok' : 'error', message: ok ? 'Isolierter Selbsttest bestanden' : 'Isolierter Selbsttest nicht vollständig bestanden', payload: { suite, checks: c } });
  return { ok, configured: true, checks: c };
}

// Produktions-Selbsttest: läuft nur, solange beide Schalter aus sind, und prüft Schlüssel, Umgebungstrennung und Sperren.
async function productionSelfTest(): Promise<{ ok: boolean; configured: boolean; refused?: string; checks: Record<string, boolean> }> {
  const secret = Deno.env.get(KEYS['production-v1'].secret);
  const sandbox = Deno.env.get(KEYS['sandbox-v1'].secret);
  if (!secret || secret.length < 32 || secret === sandbox) return { ok: false, configured: false, checks: {} };
  const client = db();
  const sw = await switches(client);
  if (sw.notes_enabled || sw.invoices_enabled) return { ok: false, configured: true, refused: 'SWITCHES_ON', checks: {} };
  const origin = Deno.env.get('SUPABASE_URL')!;
  const run = crypto.randomUUID().slice(0, 8);
  const enc = new TextEncoder();
  const call = async (keyId: string, key: string, method: string, rest: string, payload?: unknown, o: { tamper?: boolean; unsigned?: boolean } = {}) => {
    const body = payload === undefined ? new Uint8Array() : enc.encode(JSON.stringify(payload));
    const timestamp = String(Math.floor(Date.now() / 1000)); const nonce = crypto.randomUUID();
    const idempotencyKey = (payload as any)?.event_id ?? '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (!o.unsigned) {
      const signature = await signRequest(key, { keyId, method, path: `${FUNCTION_PATH}${rest}`, timestamp, nonce, idempotencyKey, body });
      Object.assign(headers, { 'X-EAnamnese-Key-Id': keyId, 'X-EAnamnese-Timestamp': timestamp, 'X-EAnamnese-Nonce': nonce, 'X-EAnamnese-Signature': o.tamper ? signature.replace(/.$/, (ch) => (ch === '0' ? '1' : '0')) : signature });
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    }
    try {
      const res = await fetch(`${origin}${FUNCTION_PATH}${rest}`, { method, headers, body: method === 'GET' ? undefined : body });
      let data: any = null; try { data = await res.json(); } catch { /* ignore */ }
      return { status: res.status, data };
    } catch { return { status: 0, data: null as any }; }
  };
  const count = async () => {
    const { count: n, error } = await client.from('integration_logs').select('id', { count: 'exact', head: true }).eq('source', PRODUCTION_SOURCE);
    if (error) throw new Error('count_failed');
    return n ?? 0;
  };
  const payload = (n: string, over: Record<string, unknown> = {}) => ({
    event_id: `prodtest-${run}-${n}`, studio_id: `prodtest-${run}-studio`, studio_name: 'Teststudio Produktionssperre', alixwork_customer_number: 'TEST-ALIX-0001',
    contract_id: `prodtest-${run}-contract`, contract_version: 1, modules: ['booking', 'anamnesis'], package: { code: 'booking-anamnesis', name: 'Testpaket' },
    monthly_price_minor: 4900, currency: 'EUR', price_basis: 'net', contract_start: '2027-01-01', status: 'active', effective_from: '2027-01-01', effective_end: null,
    billing: { tax_treatment: 'domestic_standard', vat_rate_basis_points: 1900, first_billing_month: '2027-01', invoice_day: 1, due_days: 14, free_until: null, free_period_confirmed: true, partial_month_policy: 'calendar_days' },
    ...over,
  });
  const noEffects = (d: any) => d?.effects?.customer_records_changed === false && d?.effects?.real_invoices_created === 0 && d?.effects?.customer_emails_sent === 0;
  const P = 'production-v1';
  const c: Record<string, boolean> = {};
  const before = await count();
  c.unsigned_rejected = (await call(P, secret, 'GET', '/v1/production/health', undefined, { unsigned: true })).status === 401;
  c.tampered_signature_rejected = (await call(P, secret, 'GET', '/v1/production/health', undefined, { tamper: true })).status === 401;
  c.wrong_key_rejected = (await call(P, 'x'.repeat(48), 'GET', '/v1/production/health')).status === 401;
  const health = await call(P, secret, 'GET', '/v1/production/health');
  c.health_shows_both_switches_off = health.status === 200 && health.data?.mode === 'production' && health.data?.locks?.customer_notes_enabled === false
    && health.data?.locks?.invoices_enabled === false && typeof health.data?.locks?.customer_release_required === 'boolean' && noEffects(health.data);
  if (sandbox && sandbox.length >= 32) {
    const cross = await call('sandbox-v1', sandbox, 'GET', '/v1/production/health');
    c.sandbox_key_rejected_on_production = cross.status === 403 && cross.data?.error?.code === 'ENVIRONMENT_DISABLED';
    const mixed = await call(P, sandbox, 'GET', '/v1/production/health');
    c.sandbox_secret_rejected_for_production_key = mixed.status === 401;
  }
  const reverse = await call(P, secret, 'GET', '/v1/sandbox/health');
  c.production_key_rejected_on_sandbox = reverse.status === 403 && reverse.data?.error?.code === 'ENVIRONMENT_DISABLED';
  const sync = await call(P, secret, 'POST', '/v1/production/contracts/sync', payload('a'));
  c.sync_locked_without_effect = sync.status === 403 && sync.data?.error?.code === 'ENVIRONMENT_DISABLED' && noEffects(sync.data);
  const forbidden = await call(P, secret, 'POST', '/v1/production/contracts/sync', { ...payload('b'), patient_name: 'x' });
  c.health_data_rejected = forbidden.status === 400 && forbidden.data?.error?.code === 'FORBIDDEN_DATA';
  const status = await call(P, secret, 'GET', `/v1/production/contracts/prodtest-${run}-contract/status`);
  c.status_locked = status.status === 403 && status.data?.error?.code === 'ENVIRONMENT_DISABLED';
  const billing = await billingRun(billingDeps(client), berlinDate(new Date().toISOString()), false);
  c.billing_run_skipped_switch_off = billing.skipped === 'INVOICES_SWITCH_OFF' && billing.created === 0 && billing.sent === 0 && billing.items.length === 0;
  c.no_production_state_written = (await count()) === before;
  const ok = Object.values(c).every(Boolean);
  await client.from('integration_logs').insert({ source: 'eanamnese:admin', event: 'self_test', external_id: `prodtest-${run}`, status: ok ? 'ok' : 'error', message: ok ? 'Produktionssperren bestätigt' : 'Produktionssperren nicht vollständig bestätigt', payload: { suite: 'production', checks: c } });
  return { ok, configured: true, checks: c };
}

// Selfservice-Kanal (ea-selfservice-v1): eigener, signierter Pfad …/v1/selfservice/*; alle anderen Routen laufen unverändert weiter unten.
let selfserviceHandler: ((req: Request) => Promise<Response>) | null = null;
async function selfservice(req: Request): Promise<Response> {
  try { return await (selfserviceHandler ??= createSelfservice())(req); }
  catch {
    console.error('eAnamnese selfservice request failed');
    return new Response(JSON.stringify({ ok: false, error: { code: 'TEMPORARILY_UNAVAILABLE', fields: [], retryable: true } }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
}

Deno.serve(async (req: Request) => {
  const path = new URL(req.url).pathname;
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (path.includes(SELFSERVICE_PATH)) return selfservice(req);
  if (path.endsWith('/eanamnese-api/v1/admin')) {
    const headers = { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405, headers });
    const access = await requireCallerAccess(req, corsHeaders, ['Admin', 'Super Admin']);
    if ('response' in access) return access.response;
    const body = await req.json().catch(() => null);
    if (!body || Object.keys(body).length !== 1 || !['overview', 'production_test', 'billing_preview'].includes(body.action)) {
      return new Response(JSON.stringify({ error: 'invalid_input' }), { status: 400, headers });
    }
    // Diese Freigabestufe ist rein lesend: kein Verwaltungsendpunkt kann Schalter einschalten oder Kunden freigeben.
    try {
      const client = db();
      if (body.action === 'production_test') return new Response(JSON.stringify(await productionSelfTest()), { headers });
      if (body.action === 'billing_preview') return new Response(JSON.stringify(await billingRun(billingDeps(client), berlinDate(new Date().toISOString()), true)), { headers });
      const sw = await switches(client);
      const key = Deno.env.get('EANAMNESE_PRODUCTION_HMAC_SECRET');
      const sandbox = Deno.env.get('EANAMNESE_SANDBOX_HMAC_SECRET');
      const setting = await client.from('app_settings').select('value').eq('key', 'eanamnese').maybeSingle();
      if (setting.error) throw new Error('settings_failed');
      const schedule = await client.rpc('ea_schedule_status');
      if (schedule.error) throw new Error('schedule_failed');
      let c: any = {}; try { c = JSON.parse(setting.data?.value ?? '{}').customers ?? {}; } catch { c = {}; }
      const released = Object.entries(c).filter(([, v]) => !!v && typeof v === 'object' && ((v as any).notes === true || (v as any).invoices === true))
        .map(([number, v]) => ({ number, notes: (v as any).notes === true, invoices: (v as any).invoices === true }));
      return new Response(JSON.stringify({
        notes_enabled: sw.notes_enabled, invoices_enabled: sw.invoices_enabled, customers: released, all_customers: sw.all_customers ?? { notes: false, invoices: false },
        production_key_configured: !!key && key.length >= 32 && key !== sandbox,
        production_key_id: 'production-v1', activation_locked: !(sw.notes_enabled || sw.invoices_enabled), schedule_active: schedule.data?.active === true,
      }), { headers });
    } catch { return new Response(JSON.stringify({ error: 'temporarily_unavailable' }), { status: 503, headers }); }
  }
  if (path.endsWith('/eanamnese-api/v1/internal/billing-run')) {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (req.method !== 'POST' || !machineAuthorized(req, Deno.env.get('CRON_SECRET') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) {
      return new Response(JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED' } }), { status: 401, headers });
    }
    const client = db();
    const dryRun = new URL(req.url).searchParams.get('dry_run') === '1';
    try {
      const out = await billingRun(billingDeps(client), berlinDate(new Date().toISOString()), dryRun);
      if (!dryRun && !out.skipped) await client.from('integration_logs').insert({ source: 'eanamnese:admin', event: 'billing_run', external_id: out.date, status: out.items.some((i) => i.result === 'error') ? 'error' : 'ok', message: `Rechnungen: ${out.created}, versendet: ${out.sent}`, payload: { billing_month: out.billing_month, created: out.created, sent: out.sent, items: out.items.length } });
      return new Response(JSON.stringify(out), { headers });
    } catch (e) { console.error('eAnamnese billing run failed', e instanceof Error ? e.name : 'unknown'); return new Response(JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR' } }), { status: 500, headers }); }
  }
  if (path.endsWith('/eanamnese-api/v1/internal/self-test')) {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (req.method !== 'POST' || !machineAuthorized(req, Deno.env.get('CRON_SECRET') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) {
      return new Response(JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED' } }), { status: 401, headers });
    }
    const requested = new URL(req.url).searchParams.get('suite');
    const suite = requested === 'tariffs' ? 'tariffs' : requested === 'month-status' ? 'month-status' : requested === 'lifecycle' ? 'lifecycle' : 'core';
    if (requested === 'production') {
      try { return new Response(JSON.stringify({ suite: 'production', ...(await productionSelfTest()) }), { headers }); }
      catch (e) { console.error('eAnamnese production self-test failed', e instanceof Error ? e.name : 'unknown'); return new Response(JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR' } }), { status: 500, headers }); }
    }
    try { return new Response(JSON.stringify({ suite, ...(await selfTest(suite)) }), { headers }); }
    catch (e) { console.error('eAnamnese self-test failed', e instanceof Error ? e.name : 'unknown'); return new Response(JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR' } }), { status: 500, headers }); }
  }
  return handle(req, deps());
});
