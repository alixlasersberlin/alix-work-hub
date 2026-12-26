// NUR TESTBRANCH. Eigenständige Funktion `eanamnese-api` für den gemeinsamen Systemtest eAnamnese ↔ AlixWork auf dem kanonischen Pfad
// /functions/v1/eanamnese-api/v1/selfservice/*. Wird als gebündelte Datei (testbranch/function/eanamnese-api/index.ts) ausschließlich in den
// Supabase-Testbranch uyxxbimnwujctqdjjneg eingespielt – nie in das echte Projekt (supabase/functions bleibt unverändert).
//
// Feste Sicherungen (im Code, nicht konfigurierbar):
//  1. Läuft nur, wenn SUPABASE_URL genau der Testbranch ist UND die eigene Origin dieselbe Adresse ist; sonst antwortet jede Route 503 und
//     es wird weder die Datenbank noch ein fremder Dienst angesprochen. Das echte Projekt xmrmkgfgpoundfwhnxfs ist damit ausgeschlossen.
//  2. Die Datenbank muss die Testbranch-Markierung tragen (app_settings 'ea_ss_testbranch', gesetzt von testbranch/sql/04_…).
//  3. Kein Mailanbieter: Rechnungs- und Zahlungslink-Mails werden nie versendet (Attrappe, Kennung 'testbranch-fake-…').
//  4. Kein Stripe: AlixWork spricht Stripe nie an; Zahlungen meldet ausschließlich die eAnamnese-Testumgebung (Stripe-TESTmodus dort).
//  5. Ausgehende Aufrufe sind auf die konfigurierte eAnamnese-Test-Origin begrenzt (optional zusätzlich der öffentliche EU-Dienst VIES).
//  7. Aussteller: neue Vorabprüfungen und Verträge nur für Medi Metropole GmbH (issuer_code 'MM') und nur, wenn deren Testmandant in der
//     Datenbank eingerichtet ist (testbranch/sql/08_…); Bestandsverträge der Alix Lasers GmbH laufen unverändert weiter.
//  6. Nur Selfservice-Routen: die übrigen Routen der echten Funktion eanamnese-api (Kalendermonatslauf) sind hier nicht enthalten.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildDeps, type Env } from '../src/edge.ts';
import { handle } from '../src/handler.ts';
import { selfserviceRun, type Verifier } from '../src/core.ts';
import { viesVerifier, type MailTransport } from '../src/outbound.ts';
import { createCardInvoicePdf } from '../src/pdf_card.ts';
import type { Rpc } from '../src/rpc_store.ts';
import { validDate } from '../src/schedule.ts';
import { VERSION } from '../src/wire.ts';
import { NEW_CONTRACT_ISSUER } from '../src/issuer.ts';

export const TESTBRANCH_REF = 'uyxxbimnwujctqdjjneg';
export const LIVE_REF = 'xmrmkgfgpoundfwhnxfs';
export const TESTBRANCH_ORIGIN = `https://${TESTBRANCH_REF}.supabase.co`;
export const MARKER_KEY = 'ea_ss_testbranch';
const VIES_ORIGIN = 'https://ec.europa.eu';
const SELF = '/eanamnese-api/v1/selfservice/';

/** Künstliche USt-IdNr. für den Test (Standard, ohne Netz): …999 gilt als gültig, …000 als ungültig, alles andere als „nicht prüfbar“ (→ Prüfliste). */
export const fixtureVerifier: Verifier = {
  vat: (vatId) => {
    const v = vatId.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return Promise.resolve(v === 'DE999999999' ? 'valid' : v === 'DE000000000' ? 'invalid' : 'unavailable');
  },
};

export function guardProblem(env: Env): string | null {
  let host = '';
  try { host = new URL(env('SUPABASE_URL') ?? '').host; } catch { /* leer */ }
  if (host.includes(LIVE_REF)) return 'LIVE_PROJECT';
  if (host !== `${TESTBRANCH_REF}.supabase.co`) return 'NOT_TESTBRANCH';
  if (env('EANAMNESE_SS_OWN_ORIGIN') !== TESTBRANCH_ORIGIN) return 'OWN_ORIGIN';
  let ea: URL;
  try { ea = new URL(env('EANAMNESE_SS_EA_ORIGIN') ?? ''); } catch { return 'EA_ORIGIN'; }
  if (ea.protocol !== 'https:' || ea.origin !== env('EANAMNESE_SS_EA_ORIGIN') || ea.host.includes(LIVE_REF) || ea.host.includes(TESTBRANCH_REF)) return 'EA_ORIGIN';
  if ((env('CRON_SECRET') ?? '').length < 32) return 'CRON_SECRET';
  return null;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const same = (a: string, b: string) => { if (a.length !== b.length || !a) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const berlinToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());

export type Inject = { rpc?: Rpc; fetch?: typeof fetch; marker?: () => Promise<boolean>; log?: (line: string) => void };

export function createTestbranchHandler(env: Env, inject: Inject = {}): (req: Request) => Promise<Response> {
  const problem = guardProblem(env);
  if (problem) {
    // Keine Verbindung, kein Aufruf: die Funktion ist außerhalb des Testbranchs wirkungslos.
    return (req) => Promise.resolve(new URL(req.url).pathname.includes(SELF)
      ? json(503, { ok: false, version: VERSION, error: { code: 'TESTBRANCH_GUARD', fields: [problem], retryable: false } }) : json(404, { ok: false, error: { code: 'NOT_FOUND' } }));
  }
  const log = inject.log ?? ((line: string) => console.log(line));
  const eaOrigin = env('EANAMNESE_SS_EA_ORIGIN')!;
  const viesLive = env('EA_SS_TESTBRANCH_VIES') === 'live';
  const raw = inject.fetch ?? fetch;
  /** Ausgehend nur zur eAnamnese-Test-Origin (und, falls eingeschaltet, zum öffentlichen EU-Dienst VIES). */
  const guardedFetch = ((input: string | URL | Request, init?: RequestInit) => {
    const origin = new URL(input instanceof Request ? input.url : String(input)).origin;
    if (origin !== eaOrigin && !(viesLive && origin === VIES_ORIGIN)) return Promise.reject(new Error('TESTBRANCH_GUARD: ausgehender Aufruf gesperrt'));
    return raw(input, init);
  }) as typeof fetch;
  /** Attrappe: es gibt keinen Mailanbieter; nichts verlässt den Testbranch. Protokolliert wird nur der Betreff, nie Empfänger oder Inhalt. */
  const fakeMail: MailTransport = (mail) => { log(`[testbranch] Mail NICHT versendet (Attrappe): ${mail.subject}`); return Promise.resolve({ id: `testbranch-fake-${crypto.randomUUID()}` }); };

  let rpc = inject.rpc, marker = inject.marker;
  if (!rpc || !marker) {
    const client = createClient(env('SUPABASE_URL')!, env('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    rpc ??= async (fn, args) => { const { data, error } = await client.rpc(fn, args); if (error) throw new Error(`rpc_failed:${fn}`); return data; };
    marker ??= async () => {
      const { data, error } = await client.from('app_settings').select('value').eq('key', MARKER_KEY).maybeSingle();
      if (error || !data) return false;
      try { return JSON.parse(String(data.value)).ref === TESTBRANCH_REF; } catch { return false; }
    };
  }
  const deps = buildDeps(env, rpc, guardedFetch, fakeMail, {
    verify: viesLive ? viesVerifier(guardedFetch) : fixtureVerifier,
    renderPdf: (d) => createCardInvoicePdf(d, { letterhead: null }), // ohne Abruf des Briefbogens
  });
  let marked = false;
  const cron = (req: Request) => same((req.headers.get('authorization') ?? '').replace(/^Bearer /, ''), env('CRON_SECRET') ?? '');

  return async (req) => {
    const path = new URL(req.url).pathname;
    if (!path.includes(SELF)) return json(404, { ok: false, error: { code: 'NOT_FOUND' } });
    if (!marked) { try { marked = await marker!(); } catch { marked = false; } }
    if (req.method === 'GET' && path.endsWith(`${SELF}testbranch/health`)) {
      return json(200, { ok: marked, testbranch: true, ref: TESTBRANCH_REF, version: VERSION, database_marker: marked, mail: 'fake', stripe: 'none', vat_check: viesLive ? 'vies' : 'fixture', new_contract_issuer: NEW_CONTRACT_ISSUER });
    }
    if (!marked) return json(503, { ok: false, version: VERSION, error: { code: 'TESTBRANCH_GUARD', fields: ['DATABASE_MARKER'], retryable: false } });
    if (path.endsWith(`${SELF}internal/run`)) {
      if (req.method !== 'POST' || !cron(req)) return json(401, { ok: false });
      const body = await req.json().catch(() => ({})) as { dry_run?: boolean; today?: unknown };
      // Nur im Testbranch: der Lauf darf mit einem vorgegebenen Berliner Datum rechnen (Folgemonate, erster Zahltag). Standard bleibt die Vorschau.
      if (body.today !== undefined && !validDate(body.today)) return json(400, { ok: false, error: { code: 'INVALID_INPUT', fields: ['today'] } });
      return json(200, await selfserviceRun(deps.env.production, (body.today as string | undefined) ?? berlinToday(), body.dry_run !== false));
    }
    if (path.endsWith(`${SELF}internal/pdf`)) {
      // Sichtprüfung der Kartenrechnung im Test (statt Mailanhang): liefert das PDF genau so, wie es der Versand anhängen würde.
      if (req.method !== 'POST' || !cron(req)) return json(401, { ok: false });
      const body = await req.json().catch(() => ({})) as { invoice_id?: unknown };
      if (typeof body.invoice_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.invoice_id)) return json(400, { ok: false, error: { code: 'INVALID_INPUT', fields: ['invoice_id'] } });
      const d = await deps.env.production.store.document(body.invoice_id).catch(() => null);
      if (!d) return json(404, { ok: false, error: { code: 'INVOICE_NOT_FOUND' } });
      const pdf = await createCardInvoicePdf(d, { letterhead: null });
      return new Response(pdf as unknown as BodyInit, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="Rechnung_${d.number}.pdf"` } });
    }
    return handle(req, deps);
  };
}
