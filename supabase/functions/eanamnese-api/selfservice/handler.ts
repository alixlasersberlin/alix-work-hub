// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/handler.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// NICHT BEREITGESTELLT und an keine Live-Route angeschlossen. HTTP-Schicht für ea-selfservice-v1 (Einstieg: src/edge.ts).
// Sandbox- und Produktionsschlüssel führen zu getrennten Speichern: ein Sandbox-Schlüssel erreicht nie echte Kunden, Rechnungen oder Nummernkreise.
import { preflight, preflightStatus, receiveRevocation, receiveCancellation, receiveContract, receivePayment, type Deps } from './core.ts';
import { ApiError, authenticate, MAX_BODY_BYTES, parseCancellationEvent, parseContractEvent, parsePaymentEvent, parsePreflightRequest, parseRevocationEvent, PATHS, VERSION, type Parsed } from './wire.ts';

export type HandlerDeps = {
  /** Feste eigene Origin aus der Serverkonfiguration. */
  origin: string; now: () => number; today: () => string; secret: (name: string) => string | undefined;
  env: { sandbox: Deps; production: Deps };
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const error = (status: number, code: string, fields: string[] = [], retryable = false) => json(status, { ok: false, version: VERSION, error: { code, fields, retryable } });

export async function handle(req: Request, deps: HandlerDeps): Promise<Response> {
  const url = new URL(req.url);
  // Signiert und geprüft wird der öffentliche Pfad (/functions/v1/eanamnese-api/…); die Laufzeit übergibt ihn ohne /functions/v1.
  const at = url.pathname.indexOf('/eanamnese-api/');
  const path = at >= 0 ? `/functions/v1${url.pathname.slice(at)}` : url.pathname;
  const route = req.method === 'POST' && path === PATHS.contracts ? 'contract' : req.method === 'POST' && path === PATHS.payments ? 'payment'
    : req.method === 'POST' && path === PATHS.cancellations ? 'cancellation' : req.method === 'POST' && path === PATHS.preflights ? 'preflight' : req.method === 'POST' && path === PATHS.authorizations ? 'revocation' : req.method === 'GET' && path.startsWith(`${PATHS.contracts}/`) ? 'status'
    : req.method === 'GET' && path.startsWith(`${PATHS.preflights}/`) ? 'preflight_status' : null;
  if (!route) return error(404, 'NOT_FOUND');
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.byteLength > MAX_BODY_BYTES) return error(413, 'BODY_TOO_LARGE');
  // Die Signatur bindet Pfad samt Abfrageteil; geprüft wird vor jeder inhaltlichen Auswertung.
  const auth = await authenticate({
    headers: req.headers, method: req.method, path: path + url.search, body, now: deps.now(), direction: 'inbound', origin: deps.origin, secret: deps.secret,
    claimNonce: (keyId, nonce) => deps.env[keyId.includes('production') ? 'production' : 'sandbox'].store.claimNonce(keyId, nonce),
  });
  if (!auth.ok) return error(auth.status, auth.code);
  const d = deps.env[auth.env];
  try {
    if (route === 'preflight_status') {
      // Lesender Abruf: die Idempotenz-Zeile der Signatur darf leer sein; es entsteht nie ein Kunde oder Prüffall.
      let id: string;
      try { id = decodeURIComponent(path.slice(PATHS.preflights.length + 1)); } catch { throw new ApiError(400, 'INVALID_INPUT', ['preflight_id']); }
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(id)) throw new ApiError(400, 'INVALID_INPUT', ['preflight_id']);
      const out = await preflightStatus(d, id);
      return json(out.status, out.body);
    }
    if (route === 'status') {
      const orderId = decodeURIComponent(path.slice(PATHS.contracts.length + 1));
      if (!(await d.store.settings()).enabled) throw new ApiError(403, 'ENVIRONMENT_DISABLED');
      const c = await d.store.getContract(orderId);
      if (!c) throw new ApiError(404, 'CONTRACT_NOT_FOUND', ['order_id']);
      const periods = (await d.store.periods(orderId)).map((p) => ({
        period_start: p.period_start, period_end: p.period_end, installment_no: p.installment_no, invoice_number: p.number,
        net_minor: p.price.net_minor, tax_minor: p.price.tax_minor, gross_minor: p.price.gross_minor, discounted: p.price.discounted,
        payment: p.payment, collection: p.collection, delivery: p.delivery, review: p.review,
      }));
      return json(200, { ok: true, version: VERSION, order_id: orderId, service_channel: 'selfservice', issuer_code: c.issuer_code ?? 'ALIX', contract: { status: c.status, end_date: c.end_date, collection_hold: c.collection_hold === true, payment_authorization: c.authorization_revoked ? 'revoked' : 'active', documents: c.documents ?? null, terms: c.terms ?? null, customer_match: c.customer.state, alixwork_customer_number: c.customer.state === 'matched' ? c.customer.customer_number ?? null : null }, periods });
    }
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder().decode(body)); } catch { throw new ApiError(400, 'INVALID_INPUT'); }
    const parsed: Parsed<{ event_id: string }> = route === 'contract' ? parseContractEvent(raw) : route === 'payment' ? parsePaymentEvent(raw) : route === 'preflight' ? parsePreflightRequest(raw) : route === 'revocation' ? parseRevocationEvent(raw) : parseCancellationEvent(raw);
    if (!parsed.ok) throw new ApiError(400, parsed.code, parsed.fields);
    if (parsed.data.event_id !== auth.eventId) throw new ApiError(400, 'INVALID_INPUT', ['event_id']);
    const out = route === 'contract' ? await receiveContract(d, parsed.data as never, auth.env, deps.today())
      : route === 'payment' ? await receivePayment(d, parsed.data as never, deps.today()) : route === 'preflight' ? await preflight(d, parsed.data as never)
      : route === 'revocation' ? await receiveRevocation(d, parsed.data as never) : await receiveCancellation(d, parsed.data as never);
    return json(out.status, out.body);
  } catch (e) {
    if (e instanceof ApiError) return error(e.status, e.code, e.fields, e.retryable);
    // Unerwarteter Fehler: nichts bestätigen; der Absender wiederholt mit derselben event_id.
    return error(503, 'TEMPORARILY_UNAVAILABLE', [], true);
  }
}
