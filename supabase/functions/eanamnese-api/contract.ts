import { z } from 'npm:zod@3.25.76';

export const PROTOCOL_VERSION = '1';
export const FUNCTION_PATH = '/functions/v1/eanamnese-api';
export const MAX_BODY_BYTES = 32 * 1024;
export const SANDBOX_SOURCE = 'eanamnese:sandbox';
export const PRODUCTION_SOURCE = 'eanamnese:production';
export const EFFECTS = { customer_records_changed: false, real_invoices_created: 0, customer_emails_sent: 0 } as const;

// Feste künstliche Kunden. Die Sandbox sucht niemals in echten Kundenakten.
export type Fixture = { match: 'matched' | 'ambiguous' | 'unauthorized' | 'tenant_blocked'; recipient: boolean };
export const FIXTURES: Record<string, Fixture> = {
  'TEST-ALIX-0001': { match: 'matched', recipient: true },
  'TEST-ALIX-0002': { match: 'matched', recipient: true },
  'TEST-ALIX-NO-RECIPIENT': { match: 'matched', recipient: false },
  'TEST-ALIX-AMBIGUOUS': { match: 'ambiguous', recipient: false },
  'TEST-ALIX-UNAUTHORIZED': { match: 'unauthorized', recipient: false },
  'TEST-ALIX-AT': { match: 'tenant_blocked', recipient: false },
};

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/);
const singleLine = (max: number) => z.string().max(max + 20).transform((s) => s.trim())
  .pipe(z.string().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]+$/));
const date = z.string().refine(validDate);
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const billingSchema = z.object({
  tax_treatment: z.enum(['domestic_standard', 'reverse_charge', 'exempt', 'foreign']).nullable(),
  vat_rate_basis_points: z.number().int().min(0).max(10000).nullable(),
  first_billing_month: monthSchema.nullable(),
  invoice_day: z.number().int().min(1).max(28).nullable(),
  due_days: z.number().int().min(0).max(90).nullable(),
  free_until: date.nullable(),
  free_period_confirmed: z.boolean(),
  partial_month_policy: z.literal('calendar_days').nullable(),
}).strict();

export const syncSchema = z.object({
  event_id: identifier,
  studio_id: identifier,
  studio_name: singleLine(200),
  alixwork_customer_number: singleLine(64),
  contract_id: identifier,
  contract_version: z.number().int().min(1).max(100000),
  modules: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,49}$/)).min(1).max(20),
  package: z.object({ code: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/), name: singleLine(120) }).strict(),
  monthly_price_minor: z.number().int().min(0).max(10_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/),
  price_basis: z.enum(['net', 'gross', 'unconfirmed']),
  contract_start: date,
  status: z.enum(['draft', 'active', 'paused', 'cancelled', 'ended']),
  effective_from: date,
  effective_end: date.nullable(),
  billing: billingSchema,
}).strict().superRefine((v, ctx) => {
  if (new Set(v.modules).size !== v.modules.length) ctx.addIssue({ code: 'custom', path: ['modules'], message: 'duplicate' });
  if ((v.status === 'cancelled' || v.status === 'ended') && !v.effective_end) ctx.addIssue({ code: 'custom', path: ['effective_end'], message: 'required' });
});
export type Snapshot = z.infer<typeof syncSchema>;

const HEALTH_KEYS = /patient|anamnes|diagnos|health|gesund|medi[ck]|befund|allerg|birth|geburt|symptom|therap|behandl|krank|treatment_note/i;
const TOP_KEYS = new Set(Object.keys(syncSchema.innerType().shape));
const BILLING_KEYS = new Set(Object.keys(billingSchema.shape));
const PACKAGE_KEYS = new Set(['code', 'name']);

function unknownKeys(raw: unknown): string[] {
  const out: string[] = [];
  const walk = (value: unknown, allowed: Set<string> | null) => {
    if (Array.isArray(value)) { for (const v of value) walk(v, null); return; }
    if (value === null || typeof value !== 'object') return;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!allowed || !allowed.has(k)) out.push(k);
      walk(v, allowed === TOP_KEYS && k === 'billing' ? BILLING_KEYS : allowed === TOP_KEYS && k === 'package' ? PACKAGE_KEYS : null);
    }
  };
  walk(raw, TOP_KEYS);
  return out;
}

export type ParseResult = { ok: true; data: Snapshot } | { ok: false; code: 'INVALID_INPUT' | 'FORBIDDEN_DATA'; fields: string[] };
export function parseSync(raw: unknown): ParseResult {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, code: 'INVALID_INPUT', fields: [] };
  const extra = unknownKeys(raw);
  // Namen unbekannter Felder werden weder zurückgegeben noch protokolliert.
  if (extra.some((k) => HEALTH_KEYS.test(k))) return { ok: false, code: 'FORBIDDEN_DATA', fields: [] };
  const parsed = syncSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.filter((i) => i.code !== 'unrecognized_keys').map((i) => i.path.join('.')).filter(Boolean))];
    return { ok: false, code: 'INVALID_INPUT', fields };
  }
  return { ok: true, data: parsed.data };
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return hex(await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer));
}
export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, public fields: string[] = [], public retryable = false) { super(code); }
}
export const MESSAGES: Record<string, string> = {
  INVALID_INPUT: 'Ungültige oder nicht erlaubte Angaben.',
  FORBIDDEN_DATA: 'Die Meldung enthält nicht erlaubte Felder. Patienten- und Gesundheitsdaten werden nicht angenommen.',
  UNAUTHORIZED: 'Zugang nicht bestätigt.',
  SIGNATURE_EXPIRED: 'Zeitstempel außerhalb des erlaubten Fensters.',
  REPLAY_REJECTED: 'Diese signierte Anfrage wurde bereits verwendet.',
  SCOPE_DENIED: 'Dieses Recht ist dem Schlüssel nicht zugeordnet.',
  ENVIRONMENT_DISABLED: 'Diese Umgebung ist gesperrt.',
  CUSTOMER_NOT_AUTHORIZED: 'Die Kundennummer ist für diesen Zugang nicht freigegeben.',
  CUSTOMER_UNKNOWN: 'Die Kundennummer konnte nicht zugeordnet werden.',
  CONTRACT_NOT_FOUND: 'Vertrag nicht gefunden.',
  NOT_FOUND: 'Endpunkt nicht gefunden.',
  METHOD_NOT_ALLOWED: 'Methode nicht erlaubt.',
  BODY_TOO_LARGE: 'Anfrage zu groß.',
  CUSTOMER_AMBIGUOUS: 'Die Kundennummer ist nicht eindeutig.',
  CUSTOMER_BINDING_CONFLICT: 'Studio oder Vertrag ist bereits einem anderen Kunden bzw. Studio zugeordnet.',
  IDEMPOTENCY_CONFLICT: 'Diese Event-ID wurde bereits mit anderem Inhalt übertragen.',
  VERSION_CONFLICT: 'Die Vertragsversion ist veraltet oder widerspricht dem gespeicherten Stand.',
  BILLING_CONFIGURATION_INVALID: 'Die Abrechnungsangaben sind widersprüchlich oder nicht unterstützt.',
  TENANT_BLOCKED: 'Für diesen Mandanten sind keine neuen Vorgänge erlaubt.',
  CHANGE_REQUIRES_REVIEW: 'Diese Änderung erfordert eine Prüfung und wurde nicht übernommen.',
  NOT_CONFIGURED: 'Zugang noch nicht eingerichtet.',
  TEMPORARILY_UNAVAILABLE: 'Vorübergehend nicht verfügbar. Mit derselben Event-ID wiederholen.',
  INTERNAL_ERROR: 'Verarbeitung fehlgeschlagen.',
};
