import { ApiError, canonicalJson, EFFECTS, FIXTURES, sha256Hex, type Snapshot } from './contract.ts';
import { defaultMonth, invalidFields, simulateMonth, termsFor, type Simulation } from './rules.ts';
import { resolveTariff, tariffView } from './tariffs.ts';

export type ContractState = {
  version: number; content_hash: string; studio_id: string; customer_number: string;
  versions: Snapshot[]; updated_at: string;
};
export type CommitArgs = {
  event_id: string; event_hash: string; studio_id: string; customer_number: string; contract_id: string;
  expected_version: number | null; contract: ContractState | null; result: Record<string, unknown>;
};
export type CommitOutcome = { outcome: 'committed' | 'replayed' | 'idempotency_conflict' | 'binding_conflict' | 'stale'; result?: Record<string, unknown> };
export interface Store {
  getEvent(eventId: string): Promise<{ hash: string; result: Record<string, unknown> } | null>;
  getBinding(studioId: string): Promise<{ customer_number: string } | null>;
  getContract(contractId: string): Promise<ContractState | null>;
  commit(args: CommitArgs): Promise<CommitOutcome>;
}

export type SandboxSimulation = Omit<Simulation, 'simulated_status'> & { simulated_status: Simulation['simulated_status'] | 'not_billable' };

/** Sandbox display follows the actual calculated month, never the latest contract lifecycle. */
export function sandboxSimulation(sim: Simulation): SandboxSimulation {
  if (sim.billable && sim.billable_days > 0) return sim;
  const status = sim.simulated_status !== 'ready' ? sim.simulated_status
    : sim.reason === 'PAUSED' ? 'paused' : sim.reason === 'ENDED' ? 'ended' : 'not_billable';
  return { ...sim, simulated_status: status, billable: false, net_minor: null, tax_minor: null, gross_minor: null, invoice_date: null, due_date: null };
}

/** Preserve replay identity and amounts; only repair outdated non-billable status metadata. */
function sandboxResult(result: Record<string, unknown>): Record<string, unknown> {
  if (!result.simulation || typeof result.simulation !== 'object') return result;
  const simulation = sandboxSimulation(result.simulation as Simulation);
  return { ...result, simulation,
    billing: { ...(result.billing as Record<string, unknown> ?? {}), simulated_status: simulation.simulated_status },
    invoice: { ...(result.invoice as Record<string, unknown> ?? {}), status: simulation.billable ? 'not_created' : ['blocked','pending_configuration'].includes(simulation.simulated_status) ? 'blocked' : 'not_due' },
  };
}

const MAX_VERSIONS = 50;
const PRICE_FIELDS = (s: Snapshot) => canonicalJson({ p: s.monthly_price_minor, c: s.currency, b: s.price_basis, billing: s.billing });

function view(customerNumber: string, contract: { id: string; version: number; status: string }, sim: SandboxSimulation, recipient: boolean, noteAction: string | null, versions: Snapshot[]) {
  return {
    ok: true,
    mode: 'sandbox',
    customer_match: { status: 'matched', customer_number: customerNumber },
    note: noteAction ? { status: 'simulated', action: noteAction } : { status: 'simulated' },
    contract,
    billing: { status: 'disabled', reason: 'SANDBOX_ONLY', simulated_status: sim.simulated_status, simulated_reason: sim.reason, missing_fields: sim.missing_fields },
    invoice: { status: sim.billable ? 'not_created' : sim.simulated_status === 'ready' || sim.simulated_status === 'paused' || sim.simulated_status === 'ended' || sim.simulated_status === 'not_billable' ? 'not_due' : 'blocked', billing_month: sim.billing_month },
    delivery: { status: recipient ? 'not_sent' : 'no_recipient' },
    // Nur Auskunft: welcher Artikel im Echtbetrieb berechnet würde. Der Sandbox-Status bleibt davon unberührt.
    tariff: tariffView(resolveTariff(termsFor(versions, sim.billing_month))),
    simulation: sim,
    effects: EFFECTS,
  };
}

/** Versionsregeln für beide Umgebungen: lückenlos aufsteigend, Preisänderung nur zum Monatsersten, kein Kunden- oder Studiowechsel. */
export function decideVersion<T extends ContractState>(current: T | null, payload: Snapshot, contentHash: string, nowIso: string, extra: Partial<T> = {}): { action: 'created' | 'updated' | 'unchanged'; next: T | null } {
  const { event_id: _e, ...content } = payload;
  if (!current) {
    if (payload.contract_version !== 1) throw new ApiError(422, 'CHANGE_REQUIRES_REVIEW', ['contract_version']);
    return { action: 'created', next: { version: 1, content_hash: contentHash, studio_id: payload.studio_id, customer_number: payload.alixwork_customer_number, versions: [content as Snapshot], updated_at: nowIso, ...extra } as T };
  }
  if (current.studio_id !== payload.studio_id || current.customer_number !== payload.alixwork_customer_number) throw new ApiError(409, 'CUSTOMER_BINDING_CONFLICT', ['contract_id']);
  if (payload.contract_version < current.version) throw new ApiError(409, 'VERSION_CONFLICT', ['contract_version']);
  if (payload.contract_version === current.version) {
    if (current.content_hash !== contentHash) throw new ApiError(409, 'VERSION_CONFLICT', ['contract_version']);
    return { action: 'unchanged', next: null };
  }
  if (payload.contract_version !== current.version + 1) throw new ApiError(422, 'CHANGE_REQUIRES_REVIEW', ['contract_version']);
  const prev = current.versions[current.versions.length - 1];
  if (payload.contract_start !== prev.contract_start) throw new ApiError(422, 'CHANGE_REQUIRES_REVIEW', ['contract_start']);
  if (payload.effective_from < prev.effective_from) throw new ApiError(422, 'CHANGE_REQUIRES_REVIEW', ['effective_from']);
  const priceChanged = PRICE_FIELDS(payload) !== PRICE_FIELDS(prev);
  if (priceChanged && !payload.effective_from.endsWith('-01') && payload.effective_from !== prev.effective_from) throw new ApiError(422, 'CHANGE_REQUIRES_REVIEW', ['effective_from']);
  if (current.versions.length >= MAX_VERSIONS) throw new ApiError(422, 'CHANGE_REQUIRES_REVIEW', ['contract_version']);
  return { action: 'updated', next: { ...current, version: payload.contract_version, content_hash: contentHash, versions: [...current.versions, content as Snapshot], updated_at: nowIso } };
}

export async function syncContract(store: Store, payload: Snapshot, now: () => string = () => new Date().toISOString()) {
  const { event_id: _e, ...content } = payload;
  const [eventHash, contentHash] = await Promise.all([sha256Hex(canonicalJson(payload)), sha256Hex(canonicalJson(content))]);

  for (let attempt = 0; attempt < 4; attempt++) {
    const seen = await store.getEvent(payload.event_id);
    if (seen) {
      if (seen.hash !== eventHash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
      return { status: 200, body: { ...sandboxResult(seen.result), event_id: payload.event_id, replayed: true } };
    }

    // Kundenzuordnung ausschließlich gegen feste künstliche Kunden.
    const fixture = Object.hasOwn(FIXTURES, payload.alixwork_customer_number) ? FIXTURES[payload.alixwork_customer_number] : null;
    if (!fixture) throw new ApiError(404, 'CUSTOMER_UNKNOWN', ['alixwork_customer_number']);
    if (fixture.match === 'ambiguous') throw new ApiError(409, 'CUSTOMER_AMBIGUOUS', ['alixwork_customer_number']);
    if (fixture.match === 'unauthorized') throw new ApiError(403, 'CUSTOMER_NOT_AUTHORIZED', ['alixwork_customer_number']);
    if (fixture.match === 'tenant_blocked') throw new ApiError(422, 'TENANT_BLOCKED', ['alixwork_customer_number']);

    const invalid = invalidFields(payload);
    if (invalid.length) throw new ApiError(422, 'BILLING_CONFIGURATION_INVALID', invalid);

    const binding = await store.getBinding(payload.studio_id);
    if (binding && binding.customer_number !== payload.alixwork_customer_number) throw new ApiError(409, 'CUSTOMER_BINDING_CONFLICT', ['studio_id']);

    const current = await store.getContract(payload.contract_id);
    const { action, next } = decideVersion(current, payload, contentHash, now());

    const versions = (next ?? current!).versions as Snapshot[];
    const sim = sandboxSimulation(simulateMonth(versions, defaultMonth(payload), fixture.recipient));
    const result = view(payload.alixwork_customer_number, { id: payload.contract_id, version: payload.contract_version, status: payload.status }, sim, fixture.recipient, action, versions);

    const committed = await store.commit({
      event_id: payload.event_id, event_hash: eventHash, studio_id: payload.studio_id, customer_number: payload.alixwork_customer_number,
      contract_id: payload.contract_id, expected_version: current ? current.version : null, contract: next, result,
    });
    if (committed.outcome === 'committed') return { status: action === 'unchanged' ? 200 : 201, body: { ...result, event_id: payload.event_id, replayed: false } };
    if (committed.outcome === 'replayed') return { status: 200, body: { ...sandboxResult(committed.result!), event_id: payload.event_id, replayed: true } };
    if (committed.outcome === 'idempotency_conflict') throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
    if (committed.outcome === 'binding_conflict') throw new ApiError(409, 'CUSTOMER_BINDING_CONFLICT', ['studio_id']);
    // stale: ein paralleler Aufruf war schneller; mit dem neuen Stand erneut entscheiden.
  }
  throw new ApiError(503, 'TEMPORARILY_UNAVAILABLE', [], true);
}

export async function contractStatus(store: Store, contractId: string, month: string | null) {
  const state = await store.getContract(contractId);
  if (!state) throw new ApiError(404, 'CONTRACT_NOT_FOUND', ['contract_id']);
  const latest = state.versions[state.versions.length - 1];
  const fixture = FIXTURES[state.customer_number];
  const sim = sandboxSimulation(simulateMonth(state.versions, month ?? defaultMonth(latest), fixture?.recipient ?? false));
  return {
    status: 200,
    body: { ...view(state.customer_number, { id: contractId, version: state.version, status: latest.status }, sim, fixture?.recipient ?? false, null, state.versions), last_synced_at: state.updated_at },
  };
}
