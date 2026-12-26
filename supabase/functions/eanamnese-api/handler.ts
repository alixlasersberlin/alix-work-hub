import { ApiError, EFFECTS, FIXTURES, FUNCTION_PATH, MAX_BODY_BYTES, MESSAGES, monthSchema, parseSync, PROTOCOL_VERSION } from './contract.ts';
import { authenticate, type Scope } from './auth.ts';
import { contractStatus, syncContract, type Store } from './service.ts';
import { statusProduction, syncProduction, type ProdStore } from './prod.ts';

export type Deps = {
  now: () => number; // Unixzeit in Sekunden
  secret: (name: string) => string | undefined;
  claimNonce: (keyId: string, nonce: string) => Promise<boolean>;
  store: Store;
  /** Produktiver Speicher; fehlt er, bleibt Produktion vollständig gesperrt. */
  production?: { store: ProdStore; switches: () => Promise<{ notes_enabled: boolean; invoices_enabled: boolean; all_customers?: { notes: boolean; invoices: boolean } }> };
  log?: (entry: { event: string; status: 'ok' | 'error'; message: string; request_id: string }) => Promise<void>;
};

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: HEADERS });
function failure(requestId: string, status: number, code: string, fields: string[] = [], retryable = false, unknown = false) {
  return json({
    ok: false, request_id: requestId,
    error: { code, message: MESSAGES[code] ?? MESSAGES.INTERNAL_ERROR, retryable, fields },
    // Eine abgelehnte Anfrage ändert nichts: Vertragsstand und Vermerk werden gemeinsam oder gar nicht gespeichert.
    effects: EFFECTS, ...(unknown ? { processing_unknown: true } : {}),
  }, status);
}

async function readBody(req: Request): Promise<Uint8Array | null> {
  if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return null;
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(size); let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.byteLength; }
  return out;
}

const ROUTE = /^\/v1\/(sandbox|production)\/(health|contracts\/sync|contracts\/([A-Za-z0-9][A-Za-z0-9._:-]{0,99})\/status)$/;

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(req.url);
  const at = url.pathname.indexOf('/eanamnese-api');
  const rest = at >= 0 ? url.pathname.slice(at + '/eanamnese-api'.length) : url.pathname;
  const match = rest.match(ROUTE);
  if (!match) return failure(requestId, 404, 'NOT_FOUND');
  const [, env, endpoint, contractId] = match;
  const route = endpoint === 'health' ? 'health' : endpoint === 'contracts/sync' ? 'sync' : 'status';
  if (req.method !== (route === 'sync' ? 'POST' : 'GET')) return failure(requestId, 405, 'METHOD_NOT_ALLOWED');

  let finished = false;
  try {
    const body = await readBody(req);
    if (!body) return failure(requestId, 413, 'BODY_TOO_LARGE');
    const auth = await authenticate({
      headers: req.headers, method: req.method, path: `${FUNCTION_PATH}${rest}${url.search}`, body,
      now: deps.now(), secret: deps.secret, claimNonce: deps.claimNonce,
    });
    if (!auth.ok) return failure(requestId, auth.status, auth.code, [], auth.status === 503);

    const done = async (res: Response, message: string) => {
      finished = true;
      try { await deps.log?.({ event: `${env}:${route}`, status: res.status < 400 ? 'ok' : 'error', message, request_id: requestId }); } catch { /* Protokoll darf die Antwort nicht verändern */ }
      return res;
    };
    // Jeder Schlüssel gilt nur für seine Umgebung; ein Sandbox-Schlüssel erreicht nie die Produktion und umgekehrt.
    if (auth.key.env !== env || (env === 'production' && !deps.production)) return done(failure(requestId, 403, 'ENVIRONMENT_DISABLED'), 'ENVIRONMENT_DISABLED');
    const scope: Scope = route === 'health' ? 'integration:health' : route === 'sync' ? 'contracts:sync' : 'contracts:status';
    if (!auth.key.scopes.includes(scope)) return done(failure(requestId, 403, 'SCOPE_DENIED'), 'SCOPE_DENIED');

    try {
      if (route !== 'sync' && body.byteLength) throw new ApiError(400, 'INVALID_INPUT');
      if (route === 'health' && env === 'production') {
        if (url.search) throw new ApiError(400, 'INVALID_INPUT');
        const sw = await deps.production!.switches();
        return done(json({
          ok: true, request_id: requestId, mode: 'production', protocol_version: PROTOCOL_VERSION, key_id: auth.keyId, scopes: auth.key.scopes,
          // Beide Schalter sind getrennt; ohne gemeinsame Freigabe braucht jeder Kunde eine eigene.
          locks: { customer_notes_enabled: sw.notes_enabled, invoices_enabled: sw.invoices_enabled, customer_release_required: !(sw.all_customers?.notes || sw.all_customers?.invoices) },
          effects: EFFECTS,
        }, 200), 'production');
      }
      if (route === 'health') {
        if (url.search) throw new ApiError(400, 'INVALID_INPUT');
        return done(json({
          ok: true, request_id: requestId, mode: 'sandbox', protocol_version: PROTOCOL_VERSION, key_id: auth.keyId, scopes: auth.key.scopes,
          locks: { production_enabled: false, billing_enabled: false, real_invoices: false, customer_emails: false, live_customer_lookup: false },
          test_customer_numbers: Object.keys(FIXTURES), effects: EFFECTS,
        }, 200), 'sandbox');
      }
      if (route === 'status') {
        const params = [...url.searchParams.keys()];
        const month = url.searchParams.get('billing_month');
        if (params.some((k) => k !== 'billing_month') || params.length > 1 || (month !== null && !monthSchema.safeParse(month).success)) throw new ApiError(400, 'INVALID_INPUT', ['billing_month']);
        const out = env === 'production' ? await statusProduction(deps.production!.store, contractId, month) : await contractStatus(deps.store, contractId, month);
        return done(json({ ...out.body, request_id: requestId }, out.status), env);
      }
      if (url.search) throw new ApiError(400, 'INVALID_INPUT');
      let raw: unknown;
      try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); } catch { throw new ApiError(400, 'INVALID_INPUT'); }
      const parsed = parseSync(raw);
      if (!parsed.ok) throw new ApiError(400, parsed.code, parsed.fields);
      if (req.headers.get('idempotency-key') !== parsed.data.event_id) throw new ApiError(400, 'INVALID_INPUT', ['Idempotency-Key']);
      const out = env === 'production' ? await syncProduction(deps.production!.store, parsed.data) : await syncContract(deps.store, parsed.data);
      return done(json({ ...out.body, request_id: requestId }, out.status), env);
    } catch (e) {
      if (e instanceof ApiError) return done(failure(requestId, e.status, e.code, e.fields, e.retryable), e.code);
      throw e;
    }
  } catch {
    console.error('eAnamnese request failed', requestId);
    if (finished) return failure(requestId, 500, 'INTERNAL_ERROR');
    return failure(requestId, 503, 'TEMPORARILY_UNAVAILABLE', [], true, true);
  }
}
