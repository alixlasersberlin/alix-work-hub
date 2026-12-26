// Produktiver Anschluss des Selfservice-Kanals (ea-selfservice-v1) an die bestehende Funktion eanamnese-api.
// Erreichbar ausschließlich unter …/functions/v1/eanamnese-api/v1/selfservice/*; die übrigen Routen der Funktion bleiben unberührt.
//
// Feste Sicherungen (im Code, nicht konfigurierbar):
//  1. Nur im echten Projekt und nur mit der festen eigenen Origin; die Signatur bindet genau diese Origin.
//  2. Nur Produktionsschlüssel: Sandbox-Schlüssel sind hier nicht hinterlegbar (keine Simulation in der echten Datenbank).
//  3. Solange Schlüssel, Gegenstelle, Dokumentpflicht oder die Versandentscheidung fehlen, antwortet jede Route 503 NOT_CONFIGURED –
//     vor jeder Signaturprüfung und vor jedem Datenbankzugriff des Kanals.
//  4. Kanal- und Einzugsschalter (app_settings 'eanamnese_selfservice') bleiben maßgeblich: aus = 403 ENVIRONMENT_DISABLED, kein Vertrag,
//     keine Rechnung, keine Zahlungsanforderung.
//  5. Mail: ausschließlich Absender der Medi Metropole GmbH, ohne die systemweite Archivkopie an eine Alix-Adresse; ohne ausdrückliche
//     Versandfreigabe wird nichts versendet (Zustellung bleibt „fehlgeschlagen“ = manuell).
//  6. Ausgehende Aufrufe nur an die bestätigte eAnamnese-Origin und den öffentlichen EU-Dienst VIES.
//  7. Zahlungslinks: ausschließlich die öffentliche Zahlungsseite (eigene Einstellung, nie die API-Origin der Gegenstelle, nie eine
//     Supabase-Adresse), fester Pfad, Kennung nur im Fragment.
//  9. Schlüssel: zuerst die Umgebung der Funktion; fehlen sie dort, liest der Dienst genau diese zwei Einträge über die nur für den
//     Serverdienst freigegebene Funktion ea_ss_channel_secrets() aus dem Tresor. Die Werte leben nur für die Dauer der Anfrage
//     (kein Zwischenspeicher), werden nie protokolliert und nie ausgegeben; alle Prüfungen (Länge, Verschiedenheit, fremde Schlüssel) gelten gleich.
//  8. Der Lauf rechnet standardmäßig nur vor (dry_run). Der tägliche Zeitplan (05:00 Europe/Berlin) ruft mit dry_run:false; bei
//     ausgeschaltetem Kanal wird dabei nichts gelesen, gerechnet oder erstellt (skipped).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildDeps, type Env } from './edge.ts';
import { handle } from './handler.ts';
import { selfserviceRun } from './core.ts';
import type { MailTransport } from './outbound.ts';
import type { Rpc } from './rpc_store.ts';
import { ISSUERS, mailSender, NEW_CONTRACT_ISSUER } from './issuer.ts';
import { VERSION } from './wire.ts';

export const LIVE_REF = 'xmrmkgfgpoundfwhnxfs';
const TESTBRANCH_REF = 'uyxxbimnwujctqdjjneg';
export const OWN_ORIGIN = `https://${LIVE_REF}.supabase.co`;
export const SELF = '/eanamnese-api/v1/selfservice/';
/** eAnamnese → AlixWork (Key-Id ss-in-production-v1). */
export const SECRET_IN = 'EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET';
/** AlixWork → eAnamnese (Key-Id ss-out-production-v1). */
export const SECRET_OUT = 'EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET';
/** Schlüssel anderer Kanäle: ein Selfservice-Schlüssel darf keinem davon gleichen. */
const FOREIGN_SECRETS = ['EANAMNESE_PRODUCTION_HMAC_SECRET', 'EANAMNESE_SANDBOX_HMAC_SECRET', 'CRON_SECRET'];
const VIES_ORIGIN = 'https://ec.europa.eu';
const SETTINGS_KEY = 'eanamnese_selfservice';

export type ChannelConfig = { eaOrigin: string | null; link: { origin: string; path: string } | null; mail: 'released' | 'manual' | 'undecided' };
/** Liest Gegenstelle und Versandentscheidung aus der geschützten Einstellung; alles Unklare gilt als nicht eingerichtet. */
export function parseChannelConfig(value: unknown): ChannelConfig {
  let v: Record<string, unknown> | null = null;
  try { const p = typeof value === 'string' ? JSON.parse(value) : value; if (p && typeof p === 'object' && !Array.isArray(p)) v = p as Record<string, unknown>; } catch { v = null; }
  let eaOrigin: string | null = null;
  const raw = v?.ea_origin;
  if (typeof raw === 'string') {
    try {
      const u = new URL(raw);
      if (u.protocol === 'https:' && u.origin === raw && !u.host.includes(LIVE_REF) && !u.host.includes(TESTBRANCH_REF) && u.hostname.includes('.')) eaOrigin = raw;
    } catch { eaOrigin = null; }
  }
  // Öffentliche Zahlungsseite: getrennt von der API-Origin, keine Supabase-Adresse, fester einfacher Pfad.
  let link: ChannelConfig['link'] = null;
  const lo = v?.payment_link_origin, lp = v?.payment_link_path;
  if (typeof lo === 'string' && typeof lp === 'string' && /^\/[a-z0-9-]{1,64}$/.test(lp)) {
    try {
      const u = new URL(lo);
      if (u.protocol === 'https:' && u.origin === lo && !u.port && u.hostname.includes('.') && lo !== eaOrigin && lo !== OWN_ORIGIN
        && !/(^|\.)supabase\.(co|in|net)$/i.test(u.hostname) && !/(^|\.)lovable\.(app|dev)$/i.test(u.hostname)) link = { origin: lo, path: lp };
    } catch { link = null; }
  }
  const mm = (v?.mail as Record<string, unknown> | undefined)?.MM as Record<string, unknown> | undefined;
  const mail = mm && typeof mm === 'object' && mm.released === true && mm.sender === ISSUERS.MM.email ? 'released' : mm && typeof mm === 'object' && mm.manual_delivery === true ? 'manual' : 'undecided';
  return { eaOrigin, link, mail };
}

export type Readiness = { ready: boolean; missing: string[] };
/** Technische Bereitschaft des Anschlusses. Gibt nur Namen fehlender Voraussetzungen zurück, nie Werte. */
export function readiness(env: Env, cfg: ChannelConfig, documentsRequired: boolean): Readiness {
  const missing: string[] = [];
  let host = '';
  try { host = new URL(env('SUPABASE_URL') ?? '').host; } catch { /* leer */ }
  if (host !== `${LIVE_REF}.supabase.co`) missing.push('PROJECT');
  const inbound = env(SECRET_IN) ?? '', outbound = env(SECRET_OUT) ?? '';
  if (inbound.length < 32) missing.push(SECRET_IN);
  if (outbound.length < 32) missing.push(SECRET_OUT);
  const foreign = FOREIGN_SECRETS.map((n) => env(n)).filter((s): s is string => !!s);
  if ((inbound && inbound === outbound) || foreign.some((s) => s === inbound || s === outbound)) missing.push('SECRETS_NOT_DISTINCT');
  if (!cfg.eaOrigin) missing.push('EA_ORIGIN');
  if (!cfg.link) missing.push('PAYMENT_LINK_ORIGIN');
  if (!documentsRequired) missing.push('DOCUMENTS_REQUIRED');
  if (cfg.mail === 'undecided') missing.push('MAIL_DELIVERY_DECISION');
  return { ready: missing.length === 0, missing };
}

const failure = (message: string, definite: boolean) => Object.assign(new Error(message), { definite });
/** Versand nur im Namen der Medi Metropole GmbH und nur mit Versandfreigabe; jede Ablehnung hier ist endgültig (nichts gesendet). */
export function productionMail(env: Env, fetcher: typeof fetch, cfg: ChannelConfig): MailTransport {
  const sender = mailSender(ISSUERS.MM);
  return async (mail) => {
    if (mail.from !== sender.from || mail.reply_to !== sender.reply_to) throw failure('Absender für diesen Kanal nicht zugelassen', true);
    if (cfg.mail !== 'released') throw failure('Automatischer Versand nicht freigegeben', true);
    const gateway = env('LOVABLE_API_KEY'), resend = env('RESEND_API_KEY');
    if (!gateway || !resend) throw failure('Versandkonfiguration fehlt', true);
    let res: Response;
    try {
      res = await fetcher('https://connector-gateway.lovable.dev/resend/emails', {
        method: 'POST', signal: AbortSignal.timeout(25000),
        headers: { Authorization: `Bearer ${gateway}`, 'X-Connection-Api-Key': resend, 'Content-Type': 'application/json', 'Idempotency-Key': mail.idempotency_key },
        // Keine systemweite Archivkopie: Belege der Medi Metropole GmbH gehen nicht an eine Adresse der Alix Lasers GmbH.
        body: JSON.stringify({ from: mail.from, reply_to: mail.reply_to, to: [mail.to], subject: mail.subject, text: mail.text, attachments: mail.attachments,
          headers: { 'X-Alix-No-System-Copies': '1', 'X-Entity-Ref-ID': mail.idempotency_key } }),
      });
    } catch { throw failure('Versand nicht bestätigt', false); }
    if (!res.ok) { await res.body?.cancel(); throw failure(`Versand abgelehnt (${res.status})`, res.status < 500); }
    const accepted = await res.json().catch(() => ({}));
    if (!accepted?.id) throw failure('Versandbestätigung fehlt', false);
    return { id: accepted.id as string };
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const error = (status: number, code: string, retryable = false) => json(status, { ok: false, version: VERSION, error: { code, fields: [], retryable } });
const same = (a: string, b: string) => { if (a.length !== b.length || !a) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const berlinToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());

export function createSelfservice(outerEnv: Env = (n) => Deno.env.get(n)): (req: Request) => Promise<Response> {
  const env = outerEnv;
  const client = createClient(env('SUPABASE_URL')!, env('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const rpc: Rpc = async (fn, args) => { const { data, error: e } = await client.rpc(fn, args); if (e) throw new Error(`rpc_failed:${fn}`); return data; };
  const load = async () => {
    const { data, error: e } = await client.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
    if (e) throw new Error('settings_read_failed');
    const switches = (await rpc('ea_ss_settings', {})) as { enabled?: boolean; collection_enabled?: boolean; documents_required?: boolean } | null;
    // Schlüssel aus dem Tresor nur, wenn die Umgebung sie nicht führt; ein Fehler hier lässt die Route geschlossen (Schlüssel fehlen).
    const vault: Record<string, string> = {};
    let source: 'env' | 'vault' = 'env';
    if (!env(SECRET_IN) || !env(SECRET_OUT)) {
      source = 'vault';
      try {
        const got = (await rpc('ea_ss_channel_secrets', {})) as { inbound?: unknown; outbound?: unknown } | null;
        if (!env(SECRET_IN) && typeof got?.inbound === 'string') vault[SECRET_IN] = got.inbound;
        if (!env(SECRET_OUT) && typeof got?.outbound === 'string') vault[SECRET_OUT] = got.outbound;
      } catch { /* geschlossen */ }
    }
    return { cfg: parseChannelConfig(data?.value ?? null), switches: switches ?? {}, vault, source };
  };

  return async (req) => {
    let env = outerEnv;
    const path = new URL(req.url).pathname;
    const internal = path.endsWith(`${SELF}internal/run`) ? 'run' : path.endsWith(`${SELF}internal/readiness`) ? 'readiness' : null;
    if (internal) {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
      if (req.method !== 'POST' || !same(token, env('CRON_SECRET') ?? '')) return error(401, 'UNAUTHORIZED');
    }
    let state: Awaited<ReturnType<typeof load>>;
    try { state = await load(); } catch { return error(503, 'TEMPORARILY_UNAVAILABLE', true); }
    const { cfg, switches, vault, source } = state;
    // Ab hier gilt die Umgebung dieser einen Anfrage: Umgebungswert vor Tresorwert, sonst unverändert.
    const base = env;
    env = (name) => base(name) ?? vault[name];
    const ready = readiness(env, cfg, switches.documents_required === true);
    if (internal === 'readiness') {
      // Nur Namen und Ja/Nein – nie ein Schlüsselwert, nie die Adresse der Gegenstelle.
      return json(200, {
        ok: true, version: VERSION, ready: ready.ready, missing: ready.missing, own_origin: OWN_ORIGIN, new_contract_issuer: NEW_CONTRACT_ISSUER,
        secrets: {
          inbound: { name: SECRET_IN, key_id: 'ss-in-production-v1', source: base(SECRET_IN) ? 'env' : source, set: (env(SECRET_IN) ?? '').length >= 32 },
          outbound: { name: SECRET_OUT, key_id: 'ss-out-production-v1', source: base(SECRET_OUT) ? 'env' : source, set: (env(SECRET_OUT) ?? '').length >= 32 },
        },
        ea_origin_configured: cfg.eaOrigin !== null, payment_link_configured: cfg.link !== null, mail: cfg.mail,
        switches: { enabled: switches.enabled === true, collection_enabled: switches.collection_enabled === true, documents_required: switches.documents_required === true },
      });
    }
    let runBody: { dry_run?: boolean } = {};
    if (internal === 'run') {
      runBody = await req.json().catch(() => ({})) as { dry_run?: boolean };
      // Echter Lauf (Zeitplan): ohne technische Bereitschaft oder bei ausgeschaltetem Kanal passiert nichts – keine Vorschau, kein Datenbankzugriff des Kanals.
      if (runBody?.dry_run === false && (!ready.ready || switches.enabled !== true)) {
        return json(200, { ok: true, version: VERSION, skipped: true, reason: !ready.ready ? 'NOT_CONFIGURED' : 'CHANNEL_DISABLED' });
      }
    }
    if (!ready.ready) return error(503, 'NOT_CONFIGURED');

    const eaOrigin = cfg.eaOrigin!, link = cfg.link!;
    const scoped: Env = (name) => name === 'EANAMNESE_SS_OWN_ORIGIN' ? OWN_ORIGIN : name === 'EANAMNESE_SS_EA_ORIGIN' ? eaOrigin
      : name === 'EANAMNESE_SS_LINK_ORIGIN' ? link.origin : name === 'EANAMNESE_SS_LINK_PATH' ? link.path
      : name === SECRET_IN || name === SECRET_OUT ? env(name) : undefined;
    const guarded = ((input: string | URL | Request, init?: RequestInit) => {
      const origin = new URL(input instanceof Request ? input.url : String(input)).origin;
      if (origin !== eaOrigin && origin !== VIES_ORIGIN) return Promise.reject(new Error('Ausgehender Aufruf gesperrt'));
      return fetch(input, init);
    }) as typeof fetch;
    const deps = buildDeps(scoped, rpc, guarded, productionMail(env, (input, init) => fetch(input, init), cfg));

    if (internal === 'run') {
      // Standard ist die Vorschau; nur ein ausdrückliches dry_run:false erstellt Rechnungen – und nur bei eingeschaltetem Kanal.
      return json(200, await selfserviceRun(deps.env.production, berlinToday(), runBody?.dry_run !== false));
    }
    return handle(req, deps);
  };
}
