// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/wire.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// NICHT BEREITGESTELLT (gesperrter Entwurfsordner). Schnittstellenvertrag ea-selfservice-v1: Signatur und strenge Eingabeprüfung.
// Eigene Schlüssel je Umgebung UND je Richtung; die bestehenden Schlüssel sandbox-v1/production-v1 werden nicht mitverwendet.
import { validDate, type Mode } from './schedule.ts';
import { ISSUERS, NEW_CONTRACT_ISSUER } from './issuer.ts';

export const VERSION = 'ea-selfservice-v1' as const;
export const WINDOW_SECONDS = 300;
export const MAX_BODY_BYTES = 16 * 1024;
export const BASE = '/functions/v1/eanamnese-api/v1/selfservice';
/** Gegenstelle eAnamnese (AlixWork → eAnamnese): realer Funktionspfad. */
export const EA_BASE = '/functions/v1/selfservice-alixwork-collect';
export const PATHS = {
  contracts: `${BASE}/contracts`, payments: `${BASE}/payments`, cancellations: `${BASE}/cancellations`, preflights: `${BASE}/preflights`,
  authorizations: `${BASE}/payment-authorizations`,
  collections: `${EA_BASE}/payment-collections`,
};
/** Signiert wird der Pfad genau so, wie er gesendet wird: collection_id mit encodeURIComponent kodiert (':' → '%3A'). */
export const collectionStatusPath = (collectionId: string) => `${PATHS.collections}/${encodeURIComponent(collectionId)}`;
/** Lesestand einer Vorabprüfung (eAnamnese → AlixWork, GET): preflight_id ist die event_id der Vorabprüfung. */
export const preflightStatusPath = (preflightId: string) => `${PATHS.preflights}/${encodeURIComponent(preflightId)}`;

export type Direction = 'inbound' | 'outbound'; // inbound: eAnamnese → AlixWork; outbound: AlixWork → eAnamnese
export type KeyConfig = { env: 'sandbox' | 'production'; direction: Direction; secret: string };
export const KEYS: Record<string, KeyConfig> = {
  'ss-in-sandbox-v1': { env: 'sandbox', direction: 'inbound', secret: 'EANAMNESE_SS_IN_SANDBOX_HMAC_SECRET' },
  'ss-in-production-v1': { env: 'production', direction: 'inbound', secret: 'EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET' },
  'ss-out-sandbox-v1': { env: 'sandbox', direction: 'outbound', secret: 'EANAMNESE_SS_OUT_SANDBOX_HMAC_SECRET' },
  'ss-out-production-v1': { env: 'production', direction: 'outbound', secret: 'EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET' },
};

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return hex(await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer));
}
async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export type SignParts = { keyId: string; method: string; origin: string; path: string; timestamp: string; nonce: string; eventId: string; body: Uint8Array };
/** Version und feste Ziel-Origin sind Teil der Signatur: eine Anfrage gilt nur für genau dieses Ziel und diese Vertragsversion. */
export async function sign(secret: string, p: SignParts): Promise<string> {
  const message = [VERSION, p.keyId, p.method.toUpperCase(), p.origin, p.path, p.timestamp, p.nonce, p.eventId, await sha256Hex(p.body)].join('\n');
  return `v1=${await hmacHex(secret, message)}`;
}
export async function signedHeaders(secret: string, p: SignParts): Promise<Record<string, string>> {
  return {
    'Content-Type': 'application/json', 'X-EA-SS-Version': VERSION, 'X-EA-SS-Key-Id': p.keyId, 'X-EA-SS-Timestamp': p.timestamp,
    'X-EA-SS-Nonce': p.nonce, 'X-EA-SS-Signature': await sign(secret, p), 'Idempotency-Key': p.eventId,
  };
}
function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type AuthResult = { ok: true; keyId: string; env: 'sandbox' | 'production'; eventId: string } | { ok: false; status: number; code: string };
export async function authenticate(input: {
  headers: Headers; method: string; path: string; body: Uint8Array; now: number; direction: Direction;
  /** Feste, serverseitig konfigurierte eigene Origin – nie aus dem Host-Header der Anfrage. */
  origin: string;
  secret: (name: string) => string | undefined; claimNonce: (keyId: string, nonce: string) => Promise<boolean>;
}): Promise<AuthResult> {
  const deny = (code = 'UNAUTHORIZED', status = 401): AuthResult => ({ ok: false, status, code });
  if (input.headers.get('x-ea-ss-version') !== VERSION) return deny('VERSION_UNSUPPORTED', 400);
  const keyId = input.headers.get('x-ea-ss-key-id') ?? '';
  if (!Object.hasOwn(KEYS, keyId) || KEYS[keyId].direction !== input.direction) return deny();
  const key = KEYS[keyId];
  const secret = input.secret(key.secret);
  if (!secret || secret.length < 32) return deny('NOT_CONFIGURED', 503);
  // Kein Schlüssel darf für zwei Umgebungen oder Richtungen gelten.
  if (Object.entries(KEYS).some(([id, k]) => id !== keyId && input.secret(k.secret) === secret)) return deny('NOT_CONFIGURED', 503);
  const timestamp = input.headers.get('x-ea-ss-timestamp') ?? '';
  const nonce = input.headers.get('x-ea-ss-nonce') ?? '';
  const signature = input.headers.get('x-ea-ss-signature') ?? '';
  const eventId = input.headers.get('idempotency-key') ?? '';
  if (!/^\d{9,11}$/.test(timestamp) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(nonce)
    || !/^v1=[0-9a-f]{64}$/.test(signature) || eventId.length > 100) return deny();
  const expected = await sign(secret, { keyId, method: input.method, origin: input.origin, path: input.path, timestamp, nonce, eventId, body: input.body });
  if (!equal(expected, signature)) return deny();
  if (Math.abs(input.now - Number(timestamp)) > WINDOW_SECONDS) return deny('SIGNATURE_EXPIRED');
  let fresh: boolean;
  try { fresh = await input.claimNonce(keyId, nonce); } catch { return deny('TEMPORARILY_UNAVAILABLE', 503); }
  if (!fresh) return deny('REPLAY_REJECTED');
  return { ok: true, keyId, env: key.env, eventId };
}

// ---- Nutzdaten: ausschließlich Geschäfts-, Rechnungs- und Vertragsdaten ----
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const PAYMENT_INTENT = /^pi_[A-Za-z0-9_]{8,96}$/;
const HEALTH_KEYS = /patient|anamnes|diagnos|health|gesund|medi[ck]|befund|allerg|birth|geburt|symptom|therap|behandl|krank|treatment/i;
const text = (max: number) => (v: unknown) => typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const id = (v: unknown) => typeof v === 'string' && ID.test(v);
const orderId = (v: unknown) => id(v) && (v as string).length <= 64;
const cents = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000_000;
const oneOf = (...values: unknown[]) => (v: unknown) => values.includes(v);
const nullable = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v);
const instant = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v) && !Number.isNaN(Date.parse(v));

type Shape = { [key: string]: ((v: unknown) => boolean) | Shape | { nullable: Shape } | { optional: Shape } };
type Problems = { fields: string[]; forbidden: boolean };
function check(raw: unknown, shape: Shape, path: string, out: Problems): void {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { out.fields.push(path || '$'); return; }
  const obj = raw as Record<string, unknown>;
  // Namen unbekannter Felder werden weder zurückgegeben noch protokolliert.
  for (const k of Object.keys(obj)) if (!Object.hasOwn(shape, k)) { if (HEALTH_KEYS.test(k)) out.forbidden = true; else out.fields.push(path ? `${path}.*` : '*'); }
  for (const [k, rule] of Object.entries(shape)) {
    const p = path ? `${path}.${k}` : k, v = obj[k];
    if (typeof rule === 'function') { if (!rule(v)) out.fields.push(p); continue; }
    if ('nullable' in rule && Object.keys(rule).length === 1 && typeof rule.nullable === 'object') { if (v !== null) check(v, rule.nullable as Shape, p, out); continue; }
    // Additive Felder (ab Nachtrag 2): dürfen fehlen; wenn vorhanden, gilt die volle Prüfung. null zählt wie fehlend.
    if ('optional' in rule && Object.keys(rule).length === 1 && typeof rule.optional === 'object') { if (v !== undefined && v !== null) check(v, rule.optional as Shape, p, out); continue; }
    check(v, rule as Shape, p, out);
  }
}
export type Parsed<T> = { ok: true; data: T } | { ok: false; code: 'INVALID_INPUT' | 'FORBIDDEN_DATA'; fields: string[] };
function parse<T>(raw: unknown, shape: Shape): Parsed<T> {
  const out: Problems = { fields: [], forbidden: false };
  check(raw, shape, '', out);
  if (out.forbidden) return { ok: false, code: 'FORBIDDEN_DATA', fields: [] };
  if (out.fields.length) return { ok: false, code: 'INVALID_INPUT', fields: [...new Set(out.fields)] };
  return { ok: true, data: raw as T };
}

const amounts: Shape = { net_minor: cents, tax_minor: cents, gross_minor: cents };
export type Amounts = { net_minor: number; tax_minor: number; gross_minor: number };
export type BillingParty = {
  company_name: string; street: string; postal_code: string; city: string; country: string; vat_id: string | null;
  invoice_email: string; alixwork_customer_number: string | null; company_verified: boolean;
};
export type ContractEvent = {
  version: typeof VERSION; event_type: 'contract.accepted'; event_id: string; order_id: string; studio_id: string;
  service_channel: 'selfservice'; tariff_code: string; checkout_mode: Mode; status: 'active';
  contract_start: string; first_paid_day: string; min_term_end: string; cancel_by: string; discounted_paid_periods: number;
  currency: 'EUR'; list_net_minor: number; regular: Amounts;
  first_paid_period: Amounts & { period_start: string; period_end: string };
  payment: { payment_intent_id: string; status: 'succeeded'; amount_minor: number; paid_at: string } | null;
  billing_party: BillingParty; accepted_at: string;
  /** Aussteller/Vertragspartner des Vertrags. Für neue Verträge Pflicht ('MM'); zusammen mit den Fassungen geprüft, danach unveränderlich. */
  issuer_code?: string;
  /** Additiv: die beim Abschluss tatsächlich angenommenen Fassungen (nur Kennungen und Zeitpunkt – keine Texte, keine Kartendaten). */
  documents?: AcceptedDocuments;
};
/** Fassungen für NEUE Verträge (Medi Metropole GmbH, Betreiberentscheidung 26.12.2026; nicht rechtlich geprüft). Andere Kennungen werden abgelehnt. */
export const DOCUMENTS = { ...ISSUERS[NEW_CONTRACT_ISSUER].documents } as const;
/** Fassungen der Bestandsverträge (Alix Lasers GmbH): bleiben an diesen Verträgen gespeichert, werden für keinen neuen Vertrag mehr angenommen. */
export const LEGACY_DOCUMENTS = { ...ISSUERS.ALIX.documents } as const;
const issuerCode = (v: unknown) => v === undefined || (typeof v === 'string' && /^[A-Z]{2,8}$/.test(v));
export type AcceptedDocuments = { terms_version: string; payment_authorization_version: string; accepted_at: string };
const billingParty: Shape = {
  company_name: text(200), street: text(200), postal_code: text(12), city: text(100), country: (v) => typeof v === 'string' && /^[A-Z]{2}$/.test(v),
  vat_id: nullable(text(20)), invoice_email: (v) => typeof v === 'string' && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  alixwork_customer_number: nullable(text(64)), company_verified: (v) => typeof v === 'boolean',
};
export function parseContractEvent(raw: unknown): Parsed<ContractEvent> {
  return parse<ContractEvent>(raw, {
    version: oneOf(VERSION), event_type: oneOf('contract.accepted'), event_id: id, order_id: orderId, studio_id: id,
    service_channel: oneOf('selfservice'), tariff_code: (v) => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,49}$/.test(v),
    checkout_mode: oneOf('direct', 'free_start'), status: oneOf('active'),
    contract_start: validDate, first_paid_day: validDate, min_term_end: validDate, cancel_by: validDate,
    discounted_paid_periods: oneOf(0, 12), currency: oneOf('EUR'), list_net_minor: cents, regular: amounts,
    first_paid_period: { ...amounts, period_start: validDate, period_end: validDate },
    payment: { nullable: { payment_intent_id: (v) => typeof v === 'string' && PAYMENT_INTENT.test(v), status: oneOf('succeeded'), amount_minor: cents, paid_at: instant } },
    billing_party: billingParty,
    accepted_at: instant, issuer_code: issuerCode,
    documents: { optional: { terms_version: text(64), payment_authorization_version: text(64), accepted_at: instant } },
  });
}

export const PAYMENT_RESULTS = ['succeeded', 'failed', 'requires_action', 'uncertain', 'refunded', 'disputed', 'dispute_won', 'dispute_lost'] as const;
export type PaymentResult = (typeof PAYMENT_RESULTS)[number];
export type PaymentEvent = {
  version: typeof VERSION; event_type: 'payment.result'; event_id: string; order_id: string; period_start: string; period_end: string;
  collection_id: string | null; invoice_id: string | null; payment_intent_id: string | null; result: PaymentResult;
  amount_minor: number; currency: 'EUR'; occurred_at: string; failure_code: string | null;
  /** Additiv: nur bei requires_action – sicherer, befristeter Link auf die eAnamnese-Zahlungsseite zum bestehenden PaymentIntent. */
  action?: { url: string; expires_at: string } | null;
  /** Gleichbedeutender Feldname der eAnamnese-Seite; ausgewertet wird immer `action`. Beide Felder zugleich nur mit identischem Inhalt. */
  customer_action?: { url: string; expires_at: string } | null;
};
/** Einziger Fall ohne Zahlungskennung: eindeutig fehlgeschlagen, weil bei Stripe nachweislich kein PaymentIntent entstanden ist. */
export const NOT_CREATED = 'not_created';
const actionLink: Shape = { url: (v) => typeof v === 'string' && v.length <= 1024 && /^https:\/\/[^\s]+$/.test(v), expires_at: instant };
export function parsePaymentEvent(raw: unknown): Parsed<PaymentEvent> {
  const parsed = parse<PaymentEvent>(raw, {
    version: oneOf(VERSION), event_type: oneOf('payment.result'), event_id: id, order_id: orderId, period_start: validDate, period_end: validDate,
    collection_id: nullable(id), invoice_id: nullable((v) => typeof v === 'string' && /^[0-9a-f-]{8,64}$/i.test(v)),
    payment_intent_id: nullable((v) => typeof v === 'string' && PAYMENT_INTENT.test(v)), result: oneOf(...PAYMENT_RESULTS),
    amount_minor: cents, currency: oneOf('EUR'), occurred_at: instant, failure_code: nullable((v) => typeof v === 'string' && /^[a-z0-9_]{1,64}$/.test(v)),
    action: { optional: actionLink }, customer_action: { optional: actionLink },
  });
  if (!parsed.ok) return parsed;
  {
    const d = parsed.data;
    if (d.action && d.customer_action && (d.action.url !== d.customer_action.url || d.action.expires_at !== d.customer_action.expires_at)) return { ok: false, code: 'INVALID_INPUT', fields: ['action'] };
    // Der gemeldete Rumpf bleibt unverändert (Idempotenz-Hash); ausgewertet wird das vereinheitlichte Feld.
    if (!d.action && d.customer_action) parsed.data = { ...d, action: d.customer_action };
  }
  const p = parsed.data, notCreated = p.result === 'failed' && p.failure_code === NOT_CREATED;
  // Ohne Kennung nur bei failed + not_created. Ein unklarer Ausgang (Zeitüberschreitung, Antwort verloren) darf nie so gemeldet werden:
  // er bleibt beim Absender offen, bis Stripe den Stand bestätigt.
  // 'uncertain' (additiv): der Absender weiß nicht, ob ein PaymentIntent entstanden ist – die Kennung darf dann fehlen.
  if (p.payment_intent_id === null && !notCreated && p.result !== 'uncertain') return { ok: false, code: 'INVALID_INPUT', fields: ['payment_intent_id'] };
  if (p.action && p.result !== 'requires_action') return { ok: false, code: 'INVALID_INPUT', fields: ['action'] };
  // not_created mit Kennung oder mit anderem Ergebnis widerspricht sich.
  if (p.failure_code === NOT_CREATED && (p.payment_intent_id !== null || p.result !== 'failed')) return { ok: false, code: 'INVALID_INPUT', fields: ['failure_code'] };
  return parsed;
}

/** Vorabprüfung VOR jeder Zahlungsfreigabe: eAnamnese fragt, AlixWork entscheidet serverseitig anhand der eigenen Kundendaten. */
/**
 * Additiv: Nachweise der Prüfung durch den eAnamnese-Server (nie aus dem Browser des Kunden übernommen).
 * Ohne dieses Objekt bleibt jede Vorabprüfung 'blocked'. AlixWork wertet die Nachweise selbst aus (Alter, Bezug zur Rechnungs-E-Mail,
 * eigene Prüfung der USt-IdNr.); das Kennzeichen company_verified allein genügt nie.
 */
export type Verification = {
  email: { method: 'otp' | 'magic_link'; address: string; verified_at: string };
  company: { method: 'vies' | 'commercial_register' | 'trade_license' | 'manual'; reference: string; verified_at: string };
};
export type PreflightRequest = {
  version: typeof VERSION; event_type: 'customer.preflight'; event_id: string; studio_id: string; tariff_code: string; checkout_mode: Mode; billing_party: BillingParty;
  verification?: Verification | null;
  /** Aussteller, unter dem der Vertrag geschlossen werden soll. Pflicht ('MM'): die Kundenprüfung läuft nur im Kundenbestand dieses Ausstellers. */
  issuer_code?: string;
};
export function parsePreflightRequest(raw: unknown): Parsed<PreflightRequest> {
  return parse<PreflightRequest>(raw, {
    version: oneOf(VERSION), event_type: oneOf('customer.preflight'), event_id: id, studio_id: id,
    tariff_code: (v) => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,49}$/.test(v), checkout_mode: oneOf('direct', 'free_start'), billing_party: billingParty, issuer_code: issuerCode,
    verification: { optional: {
      email: { method: oneOf('otp', 'magic_link'), address: billingParty.invoice_email as (v: unknown) => boolean, verified_at: instant },
      company: { method: oneOf('vies', 'commercial_register', 'trade_license', 'manual'), reference: text(120), verified_at: instant },
    } },
  });
}

/** Widerruf der Zahlungsermächtigung (eAnamnese → AlixWork): stoppt künftige automatische Einzüge; der Vertrag und die Zahlungspflicht bleiben. */
export type RevocationEvent = { version: typeof VERSION; event_type: 'payment_authorization.revoked'; event_id: string; order_id: string; revoked_at: string };
export function parseRevocationEvent(raw: unknown): Parsed<RevocationEvent> {
  return parse<RevocationEvent>(raw, { version: oneOf(VERSION), event_type: oneOf('payment_authorization.revoked'), event_id: id, order_id: orderId, revoked_at: instant });
}
export type CancellationEvent = { version: typeof VERSION; event_type: 'contract.cancelled'; event_id: string; order_id: string; end_date: string; received_on: string };
export function parseCancellationEvent(raw: unknown): Parsed<CancellationEvent> {
  return parse<CancellationEvent>(raw, { version: oneOf(VERSION), event_type: oneOf('contract.cancelled'), event_id: id, order_id: orderId, end_date: validDate, received_on: validDate });
}

/** Zahlungsanforderung AlixWork → eAnamnese; eAnamnese prüft sie gegen den eigenen unveränderlichen Vertrag. */
export type CollectionRequest = {
  version: typeof VERSION; event_type: 'payment.collection_requested'; event_id: string; collection_id: string; order_id: string; studio_id: string;
  invoice_id: string; invoice_number: string; installment_no: number; period_start: string; period_end: string;
  net_minor: number; tax_minor: number; gross_minor: number; currency: 'EUR';
};
export const collectionId = (orderId: string, periodStart: string) => `col:${orderId}:${periodStart}`;
export function parseCollectionRequest(raw: unknown): Parsed<CollectionRequest> {
  return parse<CollectionRequest>(raw, {
    version: oneOf(VERSION), event_type: oneOf('payment.collection_requested'), event_id: id, collection_id: id, order_id: orderId, studio_id: id,
    invoice_id: text(64), invoice_number: text(64), installment_no: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1200,
    period_start: validDate, period_end: validDate, ...amounts, currency: oneOf('EUR'),
  });
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, public fields: string[] = [], public retryable = false) { super(code); }
}
