// NUR TEST: echte lokale PostgreSQL (Wegwerf-Datenbank je Test aus der Vorlage ea_ss_tpl), echte SQL-Funktionen, echter Entwurfscode.
// Attrappen nur für Außenwirkungen: eAnamnese-Gegenstelle (prüft die Signatur), Mailtransport, USt-IdNr.-Prüfung. Kein Netz nach außen.
import postgres from 'npm:postgres@3.4.5';
import { handle, type HandlerDeps } from '../../src/handler.ts';
import { rpcStore, type Rpc } from '../../src/rpc_store.ts';
import { liveOutbound, simulatedMail, type Mail } from '../../src/outbound.ts';
import { createCardInvoicePdf } from '../../src/pdf_card.ts';
import { authenticate, BASE, KEYS, signedHeaders, VERSION, type BillingParty, type Verification } from '../../src/wire.ts';
import type { Deps } from '../../src/core.ts';

const PORT = Number(Deno.env.get('EA_SS_PG_PORT') ?? '54329');
export const ORIGIN = 'https://alixwork.example.invalid', EA_ORIGIN = 'https://eanamnese.example.invalid';
export const SECRETS: Record<string, string> = Object.fromEntries(Object.entries(KEYS).map(([id, k]) => [k.secret, `FAKE-TEST-ONLY-${id}-0000000000000000000000`]));
export const SUPER = '00000000-0000-4000-8000-0000000000a1', ADMIN = '00000000-0000-4000-8000-0000000000a2', STAFF = '00000000-0000-4000-8000-0000000000a3';

export type Switches = { enabled?: boolean; collection_enabled?: boolean; earliest_contract_start?: string; issuers?: Record<string, unknown> };
/** Künstlicher Testmandant der Medi Metropole GmbH (wie testbranch/sql/07_…): Mandant MM, Kundennummernkreis, Rechnungsnummernkreise je Monat. */
export const MM_RELEASE = { MM: { released: true, number_prefix: 'MMTEST' } };
export async function seedMm(sql: { unsafe: (q: string) => Promise<unknown> }) {
  await sql.unsafe(`insert into public.tenants (code, name, zoho_source_system) values ('MM', 'Medi Metropole GmbH (TEST)', 'mm_internal');
    insert into public.number_ranges (code, label, prefix, separator, include_year, padding, active, inherit_case, reset_yearly) values ('mm_customer', 'Kunde Medi Metropole (TEST)', 'MMTEST-KD', '-', true, 5, true, false, true);
    insert into public.invoice_number_ranges (period, start_value, digits) select 'MMTEST-' || to_char(d, 'YYYY-MM'), 1, 4 from generate_series(date '2026-01-01', date '2031-12-01', interval '1 month') d;`);
}
/** `mm: false` = Stand des echten Projekts: kein Mandant, keine Nummernkreise, keine Freigabe der Medi Metropole GmbH. */
export async function pgWorld(switches: Switches | null = { enabled: true, collection_enabled: true }, opt: { mm?: boolean } = {}) {
  const admin = postgres({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres', max: 1, onnotice: () => {} });
  const name = `ea_ss_t_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
  await admin.unsafe(`create database ${name} template ea_ss_tpl`);
  const sql = postgres({ host: '127.0.0.1', port: PORT, user: 'postgres', database: name, max: 12, onnotice: () => {} });
  const mm = opt.mm !== false;
  if (mm) await seedMm(sql);
  if (switches) await sql`insert into app_settings (key, value) values ('eanamnese_selfservice', ${JSON.stringify(mm ? { issuers: MM_RELEASE, ...switches } : switches)})`;
  for (const [id, role] of [[SUPER, 'Super Admin'], [ADMIN, 'Admin'], [STAFF, 'Vertrieb']]) {
    await sql`insert into user_profiles (id, invitation_status) values (${id}, 'accepted')`;
    await sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where name = ${role}`;
  }
  const as = (claims: Record<string, string>, role: string) => async <T>(text: string, values: unknown[] = []): Promise<T[]> => await sql.begin(async (tx) => {
    await tx.unsafe(`select set_config('role', $1, true), set_config('request.jwt.claims', $2, true)`, [role, JSON.stringify(claims)]);
    return await tx.unsafe(text, values as never[]) as unknown as T[];
  }) as T[];
  const service = as({ role: 'service_role' }, 'service_role');
  const named = (fn: string, args: Record<string, unknown>) => `select public.${fn}(${Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  /** Derselbe Aufrufweg wie supabase.rpc mit dem Dienstkonto. */
  const rpc: Rpc = async (fn, args) => (await service<{ r: unknown }>(named(fn, args), Object.values(args)))[0].r;
  const user = (uid: string) => {
    const run = as({ role: 'authenticated', sub: uid }, 'authenticated');
    return { query: run, rpc: async (fn: string, args: Record<string, unknown>) => (await run<{ r: any }>(named(fn, args), Object.values(args)))[0].r };
  };

  const clock = { now: Date.parse('2027-01-15T11:00:00Z'), today: '2027-01-15' };
  const sent = { collections: [] as Record<string, any>[], statusChecks: [] as string[], mails: [] as Mail[], badSignatures: 0 };
  const behaviour = { collection: 'accepted' as 'accepted' | 'rejected' | 'timeout' | 'error', status: 'accepted' as 'accepted' | 'unknown' | 'error', mail: 'sent' as 'sent' | 'failed' | 'uncertain', vat: 'valid' as 'valid' | 'invalid' | 'unavailable' };
  /** Attrappe der eAnamnese-Gegenstelle: prüft die Signatur wie ein echter Empfänger; kein Stripe, kein Netz. */
  const eaFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input)), body = init?.body ? new Uint8Array(init.body as ArrayBuffer) : new Uint8Array();
    const auth = await authenticate({ headers: new Headers(init?.headers), method: init?.method ?? 'GET', path: url.pathname + url.search, body, now: Math.floor(clock.now / 1000), direction: 'outbound', origin: EA_ORIGIN, secret: (n) => SECRETS[n], claimNonce: () => Promise.resolve(true) });
    if (url.origin !== EA_ORIGIN || !auth.ok) { sent.badSignatures++; return new Response('{}', { status: 401 }); }
    if (init?.method === 'POST') {
      sent.collections.push(JSON.parse(new TextDecoder().decode(body)));
      if (behaviour.collection === 'timeout') throw new Error('timeout');
      if (behaviour.collection === 'error') return new Response('{}', { status: 502 });
      return behaviour.collection === 'accepted' ? Response.json({ status: 'accepted' }) : Response.json({ status: 'rejected', reason: 'TERMS' }, { status: 422 });
    }
    sent.statusChecks.push(decodeURIComponent(url.pathname.split('/').pop()!));
    return behaviour.status === 'accepted' ? Response.json({ status: 'accepted' }) : new Response('{}', { status: behaviour.status === 'unknown' ? 404 : 503 });
  }) as typeof fetch;
  const mail = (m: Mail) => { sent.mails.push(m); if (behaviour.mail === 'sent') return Promise.resolve({ id: `fake-${sent.mails.length}` }); return Promise.reject(Object.assign(new Error('x'), { definite: behaviour.mail === 'failed' })); };
  const make = (sandbox: boolean): Deps => {
    const store = rpcStore(rpc, sandbox);
    return {
      store, eaOrigin: EA_ORIGIN, now: () => new Date(clock.now), verify: { vat: () => Promise.resolve(behaviour.vat) },
      out: liveOutbound({ store, fetch: eaFetch, mail: sandbox ? simulatedMail : mail, eaOrigin: EA_ORIGIN, keyId: sandbox ? 'ss-out-sandbox-v1' : 'ss-out-production-v1',
        secret: SECRETS[KEYS[sandbox ? 'ss-out-sandbox-v1' : 'ss-out-production-v1'].secret], now: () => Math.floor(clock.now / 1000), nonce: () => crypto.randomUUID(),
        renderPdf: (d) => createCardInvoicePdf(d, { letterhead: null }) }),
    };
  };
  const deps: HandlerDeps = { origin: ORIGIN, now: () => Math.floor(clock.now / 1000), today: () => clock.today, secret: (n) => SECRETS[n], env: { sandbox: make(true), production: make(false) } };

  /** Signierte Anfrage wie vom eAnamnese-Server. */
  const send = async (path: string, body: Record<string, unknown> | null, opt: { key?: string; tamper?: boolean; runtimePath?: boolean; nonce?: string; noIdempotencyHeader?: boolean } = {}) => {
    const keyId = opt.key ?? 'ss-in-production-v1', full = `${BASE}${path}`, bytes = body ? new TextEncoder().encode(JSON.stringify(body)) : new Uint8Array();
    const headers = await signedHeaders(SECRETS[KEYS[keyId].secret], { keyId, method: body ? 'POST' : 'GET', origin: ORIGIN, path: full, timestamp: String(Math.floor(clock.now / 1000)), nonce: opt.nonce ?? crypto.randomUUID(), eventId: body ? String(body.event_id) : '', body: bytes });
    if (opt.tamper) headers['X-EA-SS-Signature'] = `v1=${'0'.repeat(64)}`;
    if (opt.noIdempotencyHeader) delete headers['Idempotency-Key'];
    const res = await handle(new Request(`${ORIGIN}${opt.runtimePath ? full.replace('/functions/v1', '') : full}`, { method: body ? 'POST' : 'GET', headers, body: body ? bytes : undefined }), deps);
    return { status: res.status, body: await res.json() as Record<string, any> };
  };
  const one = async <T = any>(text: string, values: unknown[] = []) => (await sql.unsafe(text, values as never[]))[0] as T;
  const count = async (table: string, where = 'true') => Number((await one(`select count(*)::int as n from public.${table} where ${where}`)).n);
  const seedCustomer = async (c: { number: string; company: string; email: string; zip: string; street?: string; city?: string; country?: string; source?: string; vat?: string }) =>
    (await one(`insert into public.customers (source_system, external_customer_id, company_name, email, billing_address, raw_data) values ($1, $2, $3, $4, $5::jsonb, $6::jsonb) returning id`,
      [c.source ?? 'mm_internal', c.number, c.company, c.email, { address: c.street ?? 'Teststraße 1', zip: c.zip, city: c.city ?? 'Teststadt', country: c.country ?? 'Deutschland' }, c.vat ? { tax_reg_no: c.vat } : {}])).id as string;
  return {
    sql, rpc, user, anon: as({ role: 'anon' }, 'anon'), send, deps, clock, sent, behaviour, one, count, seedCustomer, prod: deps.env.production, sandbox: deps.env.sandbox,
    period: async (order: string, start: string, sandbox = false) => (await one(`select payload from integration_logs where source = $1 and event = 'period' and external_id = $2`, [sandbox ? 'eanamnese:selfservice:sandbox' : 'eanamnese:selfservice', `${order}:${start}`]))?.payload as Record<string, any> | undefined,
    async close() { await sql.end(); await admin.unsafe(`drop database ${name} with (force)`); await admin.end(); },
  };
}
export type PgWorld = Awaited<ReturnType<typeof pgWorld>>;

export const party = (over: Partial<BillingParty> = {}): BillingParty => ({
  company_name: 'Musterstudio Nord (Test) GmbH', street: 'Teststraße 1', postal_code: '00001', city: 'Teststadt', country: 'DE', vat_id: null,
  invoice_email: 'rechnung@musterstudio-nord.example', alixwork_customer_number: null, company_verified: true, ...over,
});
export const proof = (w: PgWorld, email: string, over: { email?: Partial<Verification['email']>; company?: Partial<Verification['company']> } = {}): Verification => ({
  email: { method: 'otp', address: email, verified_at: new Date(w.clock.now - 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z'), ...over.email },
  company: { method: 'commercial_register', reference: 'HRB 00000 B (Test)', verified_at: new Date(w.clock.now - 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z'), ...over.company },
});
export const preflightBody = (w: PgWorld, studio: string, p: BillingParty, verification: Verification | null | undefined = proof(w, p.invoice_email), tariff = 'booking', mode = 'direct') => ({
  version: VERSION, event_type: 'customer.preflight', event_id: crypto.randomUUID(), studio_id: studio, tariff_code: tariff, checkout_mode: mode, billing_party: p, issuer_code: 'MM',
  ...(verification === undefined ? {} : { verification }),
});
