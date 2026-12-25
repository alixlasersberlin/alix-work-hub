import { createClient } from 'npm:@supabase/supabase-js@2';
import { machineAuthorized } from '../_shared/job-auth.ts';
import { FUNCTION_PATH, SANDBOX_SOURCE } from './contract.ts';
import { KEYS, signRequest } from './auth.ts';
import { handle, type Deps } from './handler.ts';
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

function deps(): Deps {
  const client = db();
  return {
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
async function selfTest(suite: string): Promise<{ ok: boolean; configured: boolean; checks: Record<string, boolean> }> {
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

Deno.serve(async (req: Request) => {
  const path = new URL(req.url).pathname;
  if (path.endsWith('/eanamnese-api/v1/internal/self-test')) {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (req.method !== 'POST' || !machineAuthorized(req, Deno.env.get('CRON_SECRET') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) {
      return new Response(JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED' } }), { status: 401, headers });
    }
    const suite = new URL(req.url).searchParams.get('suite') === 'lifecycle' ? 'lifecycle' : 'core';
    try { return new Response(JSON.stringify({ suite, ...(await selfTest(suite)) }), { headers }); }
    catch (e) { console.error('eAnamnese self-test failed', e instanceof Error ? e.name : 'unknown'); return new Response(JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR' } }), { status: 500, headers }); }
  }
  return handle(req, deps());
});
