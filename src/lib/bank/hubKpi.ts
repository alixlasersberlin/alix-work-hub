import { supabase } from '@/integrations/supabase/client';
import { loadProven, provenCounts, SUGGESTION_STATUSES } from './provenList';

/**
 * Bank-Kennzahlen für die Buchhaltungs-Startseiten und die Bank-Kachel – nur lesend, mit den Rechten des Benutzers
 * und derselben Statusregel wie Buchungsliste, Detail und Export (provenList). Jede Zahl ist entweder gezählt
 * oder null („nicht verfügbar“); eine nicht gelesene Zahl wird nie als 0 ausgegeben.
 */
export type BankRegion = 'EU' | 'CH';
export interface ProvenKpi { sicher: number | null; vorschlag: number | null; einzelpruefung: number; verified: boolean }
export interface BankHubKpi {
  region: BankRegion;
  proven: ProvenKpi | null;
  /** Offene, noch nicht zugeordnete Zahlungseingänge je Währung (Betrag > 0, Eingang, keine Rücklastschrift/Dublette). */
  openIncoming: { EUR: number | null; CHF: number | null };
  /** Offene Zahlungsausgänge – keine Kundenzahlungen, eigener Bearbeitungsweg. */
  openOutgoing: number | null;
}

const head = (table: string) => (supabase.from as any)(table).select('id', { count: 'exact', head: true });
async function count(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> {
  try { const { count: n, error } = await q; return error || typeof n !== 'number' ? null : n; } catch { return null; }
}

/** Beginn des heutigen Tages in Berlin als UTC-Zeitpunkt (Sommer- und Winterzeit). */
export function berlinMidnightIso(now = new Date()): string {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now);
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (const offset of ['+01:00', '+02:00']) {
    const d = new Date(`${day}T00:00:00${offset}`);
    if (clock.format(d) === '00:00') return d.toISOString();
  }
  return new Date(`${day}T00:00:00+01:00`).toISOString();
}

/** Sicher / Vorschlag / Einzelprüfung über den Gesamtbestand. Ohne Prüfung gilt alles Gespeicherte als Einzelprüfung, nichts als sicher. */
export async function loadProvenKpi(region: BankRegion): Promise<ProvenKpi | null> {
  try { return { ...provenCounts(await loadProven(region)), verified: true }; }
  catch {
    const stored = await count(head('bank_transactions').eq('accounting_area', region).in('status', SUGGESTION_STATUSES));
    return stored === null ? null : { sicher: null, vorschlag: null, einzelpruefung: stored, verified: false };
  }
}

export async function loadBankHubKpi(region: BankRegion): Promise<BankHubKpi> {
  const open = () => head('bank_transactions').eq('accounting_area', region).eq('status', 'offen');
  const incoming = (currency: string) => count(open().gt('amount', 0).eq('transaction_type', 'eingang').eq('currency', currency)
    .not('is_return_debit', 'is', true).not('is_duplicate', 'is', true));
  const [proven, EUR, CHF, openOutgoing] = await Promise.all([loadProvenKpi(region), incoming('EUR'), incoming('CHF'), count(open().lt('amount', 0))]);
  return { region, proven, openIncoming: { EUR, CHF }, openOutgoing };
}

/** Heute verbuchte Bankbuchungen laut Bankprotokoll und heutige Zuordnungen in „Bank & Zuordnung“ (FIBU Light), je seit 0 Uhr Berlin. */
export async function loadBookedToday(now = new Date()): Promise<{ bank: number | null; fibuLight: number | null }> {
  const since = berlinMidnightIso(now);
  const [bank, fibuLight] = await Promise.all([
    count(head('bank_audit_log').eq('action', 'buchung_verbucht').gte('created_at', since)),
    count(head('op_light_bank_audit').eq('action', 'zugeordnet').gte('created_at', since)),
  ]);
  return { bank, fibuLight };
}

const sum = (...n: (number | null | undefined)[]) => (n.some(x => typeof x !== 'number') ? null : (n as number[]).reduce((a, b) => a + b, 0));
export const openIncomingTotal = (k: BankHubKpi) => sum(k.openIncoming.EUR, k.openIncoming.CHF);
/** Ungeklärt = offene Zahlungseingänge ohne Zuordnung + Bankbuchungen in Einzelprüfung; null, sobald ein Teil nicht gelesen werden konnte. */
export const unclearTotal = (k: BankHubKpi) => sum(openIncomingTotal(k), k.proven?.einzelpruefung);
