import { supabase } from '@/integrations/supabase/client';
import { clearSuggestionCache, freshSuggestions } from './matching';
import { incomingProblem, loadActiveTenants, provenStatus, verifiedTenant, REVIEW_LABEL, STALE_MATCH_NOTE, type PaymentScope } from './paymentScope';

/**
 * Eine Regel für Liste, Statusfilter, Kennzahl und Export: ein gespeichertes „sicher“/„Vorschlag“ gilt nur,
 * wenn Richtung, Gesellschaft und der aktuell beste Kandidat es belegen – dieselbe Prüfung wie im Detailkopf
 * (provenStatus). Alles andere, auch Laden und Lesefehler, ist Einzelprüfung ohne alten Score.
 * Erledigte Status (verbucht, ignoriert …) bleiben unverändert.
 */
export interface Proven { status: string; score?: number; note?: string }
export type ProvenMap = Map<string, Proven>;

const T = (n: string) => supabase.from(n as any);
const NO_COMPANY = 'Gesellschaft des Bankkontos ist nicht eindeutig belegt – Einzelprüfung.';
export const SUGGESTION_STATUSES = ['sicher', 'vorschlag'];
export const PROVEN_FILTERS = ['sicher', 'vorschlag', 'einzelpruefung'];
export const isSuggestion = (status: unknown) => SUGGESTION_STATUSES.includes(String(status ?? ''));

/** Angezeigter Status einer Bankbuchung. Ohne vorliegende Prüfung (null = lädt oder fehlgeschlagen) gilt Einzelprüfung. */
export function displayStatus(row: any, proven: ProvenMap | null | undefined): Proven {
  // Verbucht, ignoriert, offen, Dublette …: Status unverändert, aber ohne den alten Import-Score.
  if (!isSuggestion(row?.status)) return { status: String(row?.status ?? 'offen') };
  return proven?.get(String(row.id)) ?? { status: 'einzelpruefung', note: STALE_MATCH_NOTE };
}

/** Prüft gespeicherte Vorschläge im Stapel: je ein Abruf für Bankkonten und Gesellschaften, offene Belege je Gesellschaft einmal. */
export async function proveRows(rows: any[], region: 'EU' | 'CH'): Promise<ProvenMap> {
  const out: ProvenMap = new Map();
  const todo = rows.filter(r => isSuggestion(r?.status));
  if (!todo.length) return out;
  const ids = [...new Set(todo.map(r => r.bank_account_id).filter(Boolean).map(String))];
  const [accRes, tenants] = await Promise.all([
    ids.length ? T('bank_accounts').select('id,tenant_id,company_id,active').in('id', ids) : Promise.resolve({ data: [], error: null } as any),
    loadActiveTenants(),
  ]);
  if (accRes.error) throw accRes.error;
  const acc = new Map(((accRes.data ?? []) as any[]).map(a => [String(a.id), a]));
  await Promise.all(todo.map(async r => {
    const tenantId = verifiedTenant(r, acc.get(String(r.bank_account_id)));
    const known = !!tenantId && tenants.some(t => t.id === tenantId);
    const blocked = incomingProblem(r) ?? (known ? null : NO_COMPANY);
    let matches: any[] = [];
    let failed = false;
    if (!blocked) {
      const scope: PaymentScope = { tx: r, tenantId, tenants, problem: null };
      try { matches = await freshSuggestions(r, region, scope); } catch { failed = true; }
    }
    out.set(String(r.id), provenStatus(r, { loading: false, failed, blocked, matches }));
  }));
  return out;
}

const TTL_MS = 30_000;
const MAX_ROWS = 20000;
const cache = new Map<string, { at: number; data: Promise<ProvenMap> }>();
let cacheOwner = '';
/** Verwirft den Zwischenspeicher der Prüfung und der offenen Belege („Aktualisieren“, An-/Abmeldung, Mandantenwechsel). */
export function clearProven() { cache.clear(); clearSuggestionCache?.(); }

/** Wem der Zwischenspeicher gehört: angemeldeter Benutzer und gewählter Mandant. Wechselt einer davon, wird nichts wiederverwendet. */
async function currentOwner(): Promise<string> {
  let uid = '';
  try { uid = (await (supabase as any).auth?.getSession?.())?.data?.session?.user?.id ?? ''; } catch { uid = ''; }
  let tenant = '';
  try { tenant = globalThis.localStorage?.getItem('alixwork.currentTenantCode') ?? ''; } catch { tenant = ''; }
  return `${uid}|${tenant}`;
}

/** Geprüfter Status aller Bankbuchungen der Region mit gespeichertem „sicher“/„Vorschlag“ (Gesamtbestand, nicht nur eine Seite). */
export async function loadProven(region: 'EU' | 'CH'): Promise<ProvenMap> {
  const owner = await currentOwner();
  if (owner !== cacheOwner) { clearProven(); cacheOwner = owner; }
  let hit = cache.get(region);
  if (!hit || Date.now() - hit.at > TTL_MS) {
    const data = (async () => {
      const rows: any[] = [];
      for (let from = 0; ; from += 1000) {
        // Nie still abschneiden: ein unvollständiger Bestand gilt als nicht geprüft.
        if (from >= MAX_ROWS) throw new Error('Zu viele gespeicherte Vorschläge für eine vollständige Prüfung.');
        const { data, error } = await T('bank_transactions').select('*').eq('accounting_area', region)
          .in('status', SUGGESTION_STATUSES).order('id', { ascending: true }).range(from, from + 999);
        if (error) throw error;
        rows.push(...((data ?? []) as any[]));
        if ((data ?? []).length < 1000) break;
      }
      return proveRows(rows, region);
    })();
    hit = { at: Date.now(), data };
    cache.set(region, hit);
    data.catch(() => { if (cache.get(region)?.data === data) cache.delete(region); });
  }
  return hit.data;
}

export function provenCounts(proven: ProvenMap) {
  const c = { sicher: 0, vorschlag: 0, einzelpruefung: 0 };
  for (const p of proven.values()) if (p.status in c) (c as any)[p.status]++;
  return c;
}

export const filterByProven = (rows: any[], proven: ProvenMap | null, wanted: string) =>
  rows.filter(r => displayStatus(r, proven).status === wanted);

export class ExportCancelled extends Error { constructor() { super('abgebrochen'); } }
export interface PageHooks { onProgress?: (done: number, total: number) => void; cancelled?: () => boolean }

/** Alle Seiten einer Abfrage – vollständig oder gar nicht: bei Überschreitung der Obergrenze oder Abbruch wird nichts geliefert. */
export async function listAllPages(list: (page: number, pageSize: number) => Promise<{ rows: any[]; count: number }>, pageSize = 500, hooks: PageHooks = {}): Promise<any[]> {
  const all: any[] = [];
  for (let page = 0; ; page++) {
    if (hooks.cancelled?.()) throw new ExportCancelled();
    if (page * pageSize >= MAX_ROWS) throw new Error(`Mehr als ${MAX_ROWS} Buchungen – bitte den Filter eingrenzen.`);
    const res = await list(page, pageSize);
    all.push(...res.rows);
    hooks.onProgress?.(all.length, Math.max(res.count, all.length));
    if (res.rows.length < pageSize || all.length >= res.count) break;
  }
  if (hooks.cancelled?.()) throw new ExportCancelled();
  return all;
}

/**
 * Gesamtbestand zum sichtbaren Filter mit derselben Statusregel wie die Liste (für Statusfilter und „Alle gefilterten“-Export).
 * Beim Filter nach geprüftem Status ist die Prüfung Pflicht: schlägt sie fehl, gibt es einen Fehler statt einer falschen 0.
 */
export async function loadAllFiltered(
  list: (status: string[] | undefined, page: number, pageSize: number) => Promise<{ rows: any[]; count: number }>,
  opts: { region: 'EU' | 'CH'; status: string; statuses?: string[] } & PageHooks,
): Promise<{ rows: any[]; proven: ProvenMap | null }> {
  if (!opts.statuses && PROVEN_FILTERS.includes(opts.status)) {
    const [all, map] = await Promise.all([
      listAllPages((p, s) => list(SUGGESTION_STATUSES, p, s), 500, opts),
      loadProven(opts.region),
    ]);
    return { rows: filterByProven(all, map, opts.status), proven: map };
  }
  const rows = await listAllPages((p, s) => list(opts.status ? [opts.status] : opts.statuses, p, s), 500, opts);
  // Ohne vorliegende Prüfung bleibt jeder gespeicherte Vorschlag Einzelprüfung (wie in der Liste).
  const proven = rows.some(r => isSuggestion(r.status)) ? await loadProven(opts.region).catch(() => null) : null;
  return { rows, proven };
}

export const statusText = (p: Proven) => (p.status === 'einzelpruefung' ? REVIEW_LABEL : p.status);
const scoreText = (p: Proven) => (isSuggestion(p.status) ? p.score ?? '' : '');

/** Exportzeilen (CSV/Excel): Status und Score nur, soweit aktuell belegt. */
export function exportRecords(rows: any[], proven: ProvenMap | null) {
  return rows.map(r => {
    const p = displayStatus(r, proven);
    return {
      Buchungsdatum: r.booking_date, Wertstellung: r.value_date,
      Betrag: Number(r.amount), Waehrung: r.currency,
      Richtung: r.transaction_type, Name: r.sender_receiver_name ?? '',
      IBAN: r.sender_receiver_iban ?? '', Buchungstext: r.booking_text ?? '',
      Verwendungszweck: r.purpose ?? '', Status: statusText(p), Score: scoreText(p),
    };
  });
}

/** Status- und Score-Spalte des PDF-Exports. */
export const exportStatusCells = (row: any, proven: ProvenMap | null) => {
  const p = displayStatus(row, proven);
  return [statusText(p), scoreText(p)] as [string, string | number];
};
