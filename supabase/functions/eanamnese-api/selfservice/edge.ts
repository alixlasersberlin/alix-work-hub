// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/edge.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// NICHT BEREITGESTELLT. Einstieg für die spätere Übernahme nach supabase/functions/eanamnese-api/selfservice/ (siehe TESTBRANCH_RUNBOOK.md).
// In diesem Ordner wird die Datei von keinem Werkzeug gebaut oder bereitgestellt; sie ruft nichts auf, solange niemand serveSelfservice() startet.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, type HandlerDeps } from './handler.ts';
import { selfserviceRun, type Deps, type InvoiceDocument, type Verifier } from './core.ts';
import { liveOutbound, simulatedMail, viesVerifier, type MailTransport } from './outbound.ts';
import { rpcStore, type Rpc } from './rpc_store.ts';
import { BASE } from './wire.ts';

export type Env = (name: string) => string | undefined;
const berlinToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
const same = (a: string, b: string) => { if (a.length !== b.length || !a) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

/** Rechnungs- und Zahlungslink-Mails über die bestehende Resend-Anbindung; Fehler vor/ab Annahme wie im bestehenden Rechnungsversand eingestuft. */
export function resendTransport(env: Env, fetcher: typeof fetch): MailTransport {
  return async (mail) => {
    const gateway = env('LOVABLE_API_KEY'), resend = env('RESEND_API_KEY');
    if (!gateway || !resend) throw Object.assign(new Error('Versandkonfiguration fehlt'), { definite: true });
    let res: Response;
    try {
      res = await fetcher('https://connector-gateway.lovable.dev/resend/emails', {
        method: 'POST', signal: AbortSignal.timeout(25000),
        headers: { Authorization: `Bearer ${gateway}`, 'X-Connection-Api-Key': resend, 'Content-Type': 'application/json', 'Idempotency-Key': mail.idempotency_key },
        body: JSON.stringify({ from: mail.from, reply_to: mail.reply_to, to: [mail.to], subject: mail.subject, text: mail.text, attachments: mail.attachments }),
      });
    } catch { throw Object.assign(new Error('Versand nicht bestätigt'), { definite: false }); }
    if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Error(`Versand abgelehnt (${res.status})`), { definite: res.status < 500 }); }
    const accepted = await res.json().catch(() => ({}));
    if (!accepted?.id) throw Object.assign(new Error('Versandbestätigung fehlt'), { definite: false });
    return { id: accepted.id as string };
  };
}

/** `opts` nur für die isolierte Testumgebung (testbranch/entry.ts): eigene Firmenprüfung und PDF ohne Abruf des Briefbogens. */
export function buildDeps(env: Env, rpc: Rpc, fetcher: typeof fetch, mail: MailTransport, opts: { verify?: Verifier; renderPdf?: (d: InvoiceDocument) => Promise<Uint8Array> } = {}): HandlerDeps {
  const eaOrigin = env('EANAMNESE_SS_EA_ORIGIN') ?? '';
  const linkOrigin = env('EANAMNESE_SS_LINK_ORIGIN'), linkPath = env('EANAMNESE_SS_LINK_PATH');
  const actionLink = linkOrigin && linkPath ? { origin: linkOrigin, path: linkPath } : undefined;
  const make = (sandbox: boolean): Deps => {
    const store = rpcStore(rpc, sandbox);
    const keyId = sandbox ? 'ss-out-sandbox-v1' as const : 'ss-out-production-v1' as const;
    return {
      store, eaOrigin, actionLink, now: () => new Date(), verify: opts.verify ?? viesVerifier(fetcher),
      out: liveOutbound({
        store, fetch: fetcher, mail: sandbox ? simulatedMail : mail, eaOrigin, keyId,
        secret: env(sandbox ? 'EANAMNESE_SS_OUT_SANDBOX_HMAC_SECRET' : 'EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET') ?? '',
        now: () => Math.floor(Date.now() / 1000), nonce: () => crypto.randomUUID(), renderPdf: opts.renderPdf,
      }),
    };
  };
  return { origin: env('EANAMNESE_SS_OWN_ORIGIN') ?? '', now: () => Math.floor(Date.now() / 1000), today: berlinToday, secret: env, env: { sandbox: make(true), production: make(false) } };
}

/** Anfragen an …/eanamnese-api/v1/selfservice/*. Der tägliche Lauf (…/internal/run) verlangt das Zeitplan-Geheimnis und rechnet nur die echte Umgebung ab. */
export function serveSelfservice(env: Env = (n) => Deno.env.get(n)): (req: Request) => Promise<Response> {
  const client = createClient(env('SUPABASE_URL')!, env('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const rpc: Rpc = async (fn, args) => { const { data, error } = await client.rpc(fn, args); if (error) throw new Error(`rpc_failed:${fn}`); return data; };
  const deps = buildDeps(env, rpc, fetch, resendTransport(env, fetch));
  return async (req) => {
    const path = new URL(req.url).pathname;
    if (path.endsWith('/v1/selfservice/internal/run')) {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
      if (req.method !== 'POST' || !same(token, env('CRON_SECRET') ?? '')) return new Response(JSON.stringify({ ok: false }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      const body = await req.json().catch(() => ({})) as { dry_run?: boolean };
      // Standard ist die Vorschau; nur ein ausdrückliches dry_run:false erstellt Rechnungen.
      const result = await selfserviceRun(deps.env.production, berlinToday(), body.dry_run !== false);
      return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    return handle(req, deps);
  };
}
export { BASE };
