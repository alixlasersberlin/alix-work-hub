// Produktiver Teil: echte Kundenzuordnung, Kundenvermerk und Monatsrechnung.
// Jede Wirkung hängt an zwei getrennten Schaltern und an der Freigabe des einzelnen Kunden; die Datenbank prüft beides erneut.
import { ApiError, canonicalJson, sha256Hex, type Snapshot } from './contract.ts';
import { defaultMonth, invalidFields, simulateMonth, termsFor, type Simulation } from './rules.ts';
import { decideVersion, type ContractState } from './service.ts';
import { resolveTariff, tariffView } from './tariffs.ts';

export type Facts =
  | { status: 'disabled' | 'not_authorized' | 'unknown' | 'ambiguous' | 'tenant_blocked' }
  | { status: 'matched'; customer_id: string; write_note: boolean; invoices: boolean; recipient: boolean; domestic: boolean };
export type Matched = Extract<Facts, { status: 'matched' }>;
export type ProdContract = ContractState & { customer_id: string };
export type InvoiceInfo = { invoice_id: string; number: string; delivery: 'sent' | 'sending' | 'failed' | 'uncertain' | 'not_sent' };
export type ProdCommitArgs = {
  event_id: string; event_hash: string; studio_id: string; customer_number: string; customer_id: string; contract_id: string;
  expected_version: number | null; contract: ProdContract | null; result: Record<string, unknown>; note: string; write_note: boolean;
};
export type ProdOutcome = { outcome: 'committed' | 'replayed' | 'idempotency_conflict' | 'binding_conflict' | 'stale' | Exclude<Facts['status'], 'matched'>; result?: Record<string, unknown> };
export interface ProdStore {
  facts(customerNumber: string): Promise<Facts>;
  getEvent(eventId: string): Promise<{ hash: string; result: Record<string, unknown> } | null>;
  getBinding(studioId: string): Promise<{ customer_number: string } | null>;
  getContract(contractId: string): Promise<ProdContract | null>;
  commit(args: ProdCommitArgs): Promise<ProdOutcome>;
  invoice(contractId: string, month: string): Promise<InvoiceInfo | null>;
}

function refuse(status: Exclude<Facts['status'], 'matched'>): never {
  if (status === 'disabled') throw new ApiError(403, 'ENVIRONMENT_DISABLED');
  if (status === 'not_authorized') throw new ApiError(403, 'CUSTOMER_NOT_AUTHORIZED', ['alixwork_customer_number']);
  if (status === 'unknown') throw new ApiError(404, 'CUSTOMER_UNKNOWN', ['alixwork_customer_number']);
  if (status === 'ambiguous') throw new ApiError(409, 'CUSTOMER_AMBIGUOUS', ['alixwork_customer_number']);
  throw new ApiError(422, 'TENANT_BLOCKED', ['alixwork_customer_number']);
}

const de = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const money = (minor: number) => `${Math.floor(minor / 100).toLocaleString('de-DE')},${String(minor % 100).padStart(2, '0')} €`;
const MODULES: Record<string, string> = { booking: 'Terminbuchung', anamnesis: 'Anamnese' };
export function berlinDate(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/** Der eine Vermerk je Vertrag; enthält ausschließlich Studio- und Vertragsangaben. */
export function noteText(p: Snapshot, reportedOn: string): string {
  const basis = p.price_basis === 'net' ? 'netto zzgl. USt.' : p.price_basis === 'gross' ? 'brutto inkl. USt.' : 'Netto/Brutto nicht bestätigt';
  const free = p.billing.free_until ? `bis ${de(p.billing.free_until)}${p.billing.free_period_confirmed ? '' : ' (nicht bestätigt)'}` : p.billing.free_period_confirmed ? 'keine' : 'nicht bestätigt';
  const status = p.status === 'active' ? `aktiv seit ${de(p.effective_from)}` : p.status === 'paused' ? `pausiert seit ${de(p.effective_from)}`
    : p.status === 'draft' ? 'Entwurf' : `${p.status === 'cancelled' ? 'gekündigt' : 'beendet'} zum ${de(p.effective_end!)}`;
  return [
    'Nutzt eAnamnese',
    `Studio: ${p.studio_name}`,
    `Paket: ${p.package.name} (${p.package.code})`,
    `Module: ${p.modules.map((m) => MODULES[m] ?? m).join(', ')}`,
    `Monatspreis: ${money(p.monthly_price_minor)} ${basis}`,
    `Vertragsbeginn: ${de(p.contract_start)}`,
    `Gratisphase: ${free}`,
    `Status: ${status}`,
    `Vertragsfassung: ${p.contract_version}`,
    `Letzte Meldung: ${de(reportedOn)}`,
  ].join('\n');
}

/** Rechenregeln wie in der Sandbox; zusätzlich gilt 19 % nur für bestätigte deutsche Inlandskunden. */
export function prodSimulation(versions: Snapshot[], month: string, facts: Matched): Simulation {
  const sim = simulateMonth(versions, month, facts.recipient);
  if (sim.simulated_status !== 'ready') return sim;
  const block = (reason: string): Simulation => ({ ...sim, simulated_status: 'blocked', reason, billable: false, net_minor: null, tax_minor: null, gross_minor: null, invoice_date: null, due_date: null });
  if (!facts.domestic) return block('TAX_REVIEW_REQUIRED');
  // Unbekanntes Paket oder widersprüchliche Module: keine Rechnung, bis der Vertrag eindeutig ist.
  const tariff = resolveTariff(termsFor(versions, month));
  return tariff.kind === 'blocked' ? block(tariff.reason) : sim;
}

function view(customerNumber: string, contract: { id: string; version: number; status: string }, sim: Simulation, facts: Matched,
  note: Record<string, unknown>, invoice: InvoiceInfo | null, changed: boolean, versions: Snapshot[]) {
  const notDue = sim.simulated_status === 'ready' || sim.simulated_status === 'paused' || sim.simulated_status === 'ended';
  return {
    ok: true,
    mode: 'production',
    customer_match: { status: 'matched', customer_number: customerNumber },
    note,
    contract,
    billing: facts.invoices
      ? { status: sim.simulated_status, reason: sim.reason, missing_fields: sim.missing_fields }
      : { status: 'disabled', reason: 'INVOICES_NOT_RELEASED', missing_fields: sim.missing_fields },
    invoice: invoice ? { status: 'issued', billing_month: sim.billing_month, number: invoice.number }
      : { status: !facts.invoices ? 'not_created' : sim.billable ? 'pending' : notDue ? 'not_due' : 'blocked', billing_month: sim.billing_month },
    delivery: { status: invoice ? invoice.delivery : facts.recipient ? 'not_sent' : 'no_recipient' },
    tariff: tariffView(resolveTariff(termsFor(versions, sim.billing_month))),
    simulation: sim,
    effects: { customer_records_changed: changed, real_invoices_created: 0, customer_emails_sent: 0 },
  };
}
const unchanged = (body: Record<string, unknown>) => ({ ...body, effects: { customer_records_changed: false, real_invoices_created: 0, customer_emails_sent: 0 } });

export async function syncProduction(store: ProdStore, payload: Snapshot, now: () => string = () => new Date().toISOString()) {
  const { event_id: _e, ...content } = payload;
  const [eventHash, contentHash] = await Promise.all([sha256Hex(canonicalJson(payload)), sha256Hex(canonicalJson(content))]);

  for (let attempt = 0; attempt < 4; attempt++) {
    // Schalter und Kundenfreigabe zuerst: ohne beides wird nichts gelesen oder gespeichert.
    const facts = await store.facts(payload.alixwork_customer_number);
    if (facts.status !== 'matched') refuse(facts.status);
    const matched = facts as Matched;

    const seen = await store.getEvent(payload.event_id);
    if (seen) {
      if (seen.hash !== eventHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
      return { status: 200, body: { ...unchanged(seen.result), event_id: payload.event_id, replayed: true } };
    }
    const invalid = invalidFields(payload);
    if (invalid.length) throw new ApiError(422, 'BILLING_CONFIGURATION_INVALID', invalid);
    const binding = await store.getBinding(payload.studio_id);
    if (binding && binding.customer_number !== payload.alixwork_customer_number) throw new ApiError(409, 'CUSTOMER_BINDING_CONFLICT', ['studio_id']);

    const current = await store.getContract(payload.contract_id);
    if (current && current.customer_id !== matched.customer_id) throw new ApiError(409, 'CUSTOMER_BINDING_CONFLICT', ['contract_id']);
    const stamp = now();
    const { action, next } = decideVersion<ProdContract>(current, payload, contentHash, stamp, { customer_id: matched.customer_id });

    const versions = (next ?? current!).versions as Snapshot[];
    const month = defaultMonth(payload);
    const sim = prodSimulation(versions, month, matched);
    const invoice = await store.invoice(payload.contract_id, month);
    const note = matched.write_note ? { status: 'written', action: current ? 'updated' : 'created' } : { status: 'disabled', reason: 'NOTES_NOT_RELEASED' };
    const result = view(payload.alixwork_customer_number, { id: payload.contract_id, version: payload.contract_version, status: payload.status }, sim, matched, note, invoice, matched.write_note, versions);

    const committed = await store.commit({
      event_id: payload.event_id, event_hash: eventHash, studio_id: payload.studio_id, customer_number: payload.alixwork_customer_number,
      customer_id: matched.customer_id, contract_id: payload.contract_id, expected_version: current ? current.version : null, contract: next, result,
      note: noteText(payload, berlinDate(stamp)), write_note: matched.write_note,
    });
    if (committed.outcome === 'committed') return { status: action === 'unchanged' ? 200 : 201, body: { ...result, event_id: payload.event_id, replayed: false } };
    if (committed.outcome === 'replayed') return { status: 200, body: { ...unchanged(committed.result!), event_id: payload.event_id, replayed: true } };
    if (committed.outcome === 'idempotency_conflict') throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
    if (committed.outcome === 'binding_conflict') throw new ApiError(409, 'CUSTOMER_BINDING_CONFLICT', ['studio_id']);
    if (committed.outcome !== 'stale') refuse(committed.outcome);
    // stale: Stand, Schalter oder Zuordnung haben sich zwischenzeitlich geändert; neu entscheiden.
  }
  throw new ApiError(503, 'TEMPORARILY_UNAVAILABLE', [], true);
}

export async function statusProduction(store: ProdStore, contractId: string, month: string | null) {
  const state = await store.getContract(contractId);
  // Ohne Schalter bleibt auch die Existenz eines Vertrags verborgen.
  const facts = await store.facts(state?.customer_number ?? '-');
  if (!state) throw facts.status === 'disabled' ? new ApiError(403, 'ENVIRONMENT_DISABLED') : new ApiError(404, 'CONTRACT_NOT_FOUND', ['contract_id']);
  if (facts.status !== 'matched') refuse(facts.status);
  const matched = facts as Matched;
  const latest = state.versions[state.versions.length - 1];
  const m = month ?? defaultMonth(latest);
  const sim = prodSimulation(state.versions, m, matched);
  const note = matched.write_note ? { status: 'written' } : { status: 'disabled', reason: 'NOTES_NOT_RELEASED' };
  return {
    status: 200,
    body: { ...view(state.customer_number, { id: contractId, version: state.version, status: latest.status }, sim, matched, note, await store.invoice(contractId, m), false, state.versions), last_synced_at: state.updated_at },
  };
}

// ---- Monatsrechnung ----
export type IssueArgs = {
  contract_id: string; month: string; expected_version: number; net_minor: number; tax_minor: number; gross_minor: number;
  period_start: string; period_end: string; package: string;
  /** Artikelnummer nur beim Standardtarif; sonst bleibt es die bisherige Position zum bestätigten Vertragspreis. */
  article_sku: string | null; billable_days: number;
};
export type IssueResult = { outcome: 'created' | 'existing' | 'stale' | 'blocked'; reason?: string; invoice_id?: string; number?: string };
export type Delivery = 'sent' | 'already' | 'failed' | 'uncertain' | 'no_recipient' | 'switched_off';
export interface BillingDeps {
  invoicesEnabled(): Promise<boolean>;
  contractIds(limit: number): Promise<string[]>;
  getContract(contractId: string): Promise<ProdContract | null>;
  facts(customerNumber: string): Promise<Facts>;
  invoice(contractId: string, month: string): Promise<InvoiceInfo | null>;
  issue(args: IssueArgs): Promise<IssueResult>;
  deliver(invoiceId: string): Promise<Delivery>;
}
export type RunItem = { contract_id: string; result: string; reason?: string | null; number?: string; delivery?: string; article_number?: string | null; net_minor?: number | null; gross_minor?: number | null; period_start?: string | null; period_end?: string | null };

/** Page size is not a total limit: every released studio must remain eligible. */
export async function allContractIds(page: (offset: number, size: number) => Promise<string[]>, size = 200): Promise<string[]> {
  const ids = new Set<string>();
  for (let offset = 0; ; offset += size) {
    const rows = await page(offset, size);
    for (const id of rows) ids.add(id);
    if (rows.length < size) return [...ids];
  }
}

/**
 * Täglicher Lauf (Berliner Datum). Nur der laufende Monat, nie rückwirkend. Unmittelbar vor jeder Rechnung werden
 * Vertragsfassung, Gratisphase, Pause, Kündigung, Schalter und Kundenfreigabe neu gelesen; die Datenbank prüft erneut.
 */
export async function billingRun(deps: BillingDeps, today: string, dryRun: boolean, limit = 200) {
  const month = today.slice(0, 7);
  const out = { ok: true, date: today, billing_month: month, dry_run: dryRun, skipped: null as string | null, created: 0, sent: 0, items: [] as RunItem[] };
  if (!(await deps.invoicesEnabled())) return { ...out, skipped: 'INVOICES_SWITCH_OFF' };
  if (month < '2027-01') return { ...out, skipped: 'BEFORE_FIRST_BILLING_MONTH' };

  for (const id of await deps.contractIds(limit)) {
    const item: RunItem = { contract_id: id, result: 'skipped' };
    out.items.push(item);
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const state = await deps.getContract(id);
        if (!state) { item.reason = 'CONTRACT_NOT_FOUND'; break; }
        const facts = await deps.facts(state.customer_number);
        if (facts.status !== 'matched') { item.reason = `CUSTOMER_${facts.status.toUpperCase()}`; break; }
        if (!facts.invoices) { item.reason = 'CUSTOMER_NOT_RELEASED'; break; }
        if (facts.customer_id !== state.customer_id) { item.result = 'blocked'; item.reason = 'CUSTOMER_CHANGED'; break; }

        let invoice = await deps.invoice(id, month);
        if (!invoice) {
          const sim = prodSimulation(state.versions, month, facts);
          Object.assign(item, { net_minor: sim.net_minor, gross_minor: sim.gross_minor, period_start: sim.period_start, period_end: sim.period_end });
          if (!sim.billable) { item.result = sim.simulated_status === 'blocked' || sim.simulated_status === 'pending_configuration' ? 'blocked' : 'not_due'; item.reason = sim.reason; break; }
          if (today < sim.invoice_date!) { item.result = 'not_due'; item.reason = 'BEFORE_FIRST_BILLABLE_DAY'; break; }
          const tariff = resolveTariff(termsFor(state.versions, month));
          const article = tariff.kind === 'standard' ? tariff.tariff : null;
          item.article_number = article?.sku ?? null;
          if (dryRun) { item.result = 'would_create'; break; }
          const issued = await deps.issue({
            contract_id: id, month, expected_version: state.version, net_minor: sim.net_minor!, tax_minor: sim.tax_minor!, gross_minor: sim.gross_minor!,
            period_start: sim.period_start!, period_end: sim.period_end!, package: article?.name ?? termsFor(state.versions, month).package.name,
            article_sku: article?.sku ?? null, billable_days: sim.billable_days,
          });
          if (issued.outcome === 'stale') { item.reason = 'CHANGED_DURING_RUN'; continue; }
          if (issued.outcome === 'blocked') { item.result = 'blocked'; item.reason = issued.reason ?? null; break; }
          if (issued.outcome === 'created') out.created++;
          item.reason = null;
          invoice = { invoice_id: issued.invoice_id!, number: issued.number!, delivery: 'not_sent' };
          item.result = issued.outcome;
        } else item.result = 'existing';

        item.number = invoice.number;
        item.delivery = invoice.delivery;
        // Nur nie begonnene oder endgültig abgelehnte Sendungen; ein unklarer Versand wird nie wiederholt.
        if (!dryRun && (invoice.delivery === 'not_sent' || invoice.delivery === 'failed')) {
          item.delivery = await deps.deliver(invoice.invoice_id);
          if (item.delivery === 'sent') out.sent++;
        }
        break;
      }
    } catch {
      item.result = 'error'; item.reason = 'PROCESSING_FAILED';
    }
  }
  return out;
}
