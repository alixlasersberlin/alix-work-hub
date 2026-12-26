// Verbindlicher Tarifkatalog „Termine & eAnamnese“: Paketcode → Artikel. Dieselbe Zuordnung prüft die Datenbank (ea_tariffs) erneut.
// Der Vertragspreis bleibt maßgeblich: nur ein Vertrag, der Paket, Module und Nettopreis des Standardtarifs trägt, wird als Artikel berechnet.
import type { Snapshot } from './contract.ts';

export type Tariff = { code: string; sku: string; name: string; net_minor: number; tax_minor: number; gross_minor: number; modules: string[] };
export const TARIFFS: Record<string, Tariff> = {
  booking: { code: 'booking', sku: 'EA-TERM-PLUS', name: 'Online Terminplaner Studio Plus', net_minor: 1995, tax_minor: 379, gross_minor: 2374, modules: ['booking'] },
  anamnesis: { code: 'anamnesis', sku: 'EA-ANAM-PLUS', name: 'eAnamnese Plus', net_minor: 1995, tax_minor: 379, gross_minor: 2374, modules: ['anamnesis'] },
  'booking-anamnesis': { code: 'booking-anamnesis', sku: 'EA-PRO', name: 'PRO Paket – Online Terminplaner Studio & eAnamnese Plus', net_minor: 2995, tax_minor: 569, gross_minor: 3564, modules: ['booking', 'anamnesis'] },
};
export const TARIFF_UNIT = 'Monat';

export type TariffDecision =
  | { kind: 'standard'; tariff: Tariff }
  | { kind: 'individual'; code: string }
  | { kind: 'blocked'; code: string; reason: 'PACKAGE_UNKNOWN' | 'PACKAGE_MODULES_MISMATCH' };

/** Unbekanntes Paket oder widersprüchliche Module sperren die Rechnung; ein abweichender bestätigter Preis bleibt ein individueller Vertrag. */
export function resolveTariff(s: Pick<Snapshot, 'package' | 'modules' | 'monthly_price_minor' | 'price_basis'>): TariffDecision {
  const code = s.package.code;
  const tariff = Object.hasOwn(TARIFFS, code) ? TARIFFS[code] : null;
  if (!tariff) return { kind: 'blocked', code, reason: 'PACKAGE_UNKNOWN' };
  const modules = [...s.modules].sort();
  if (modules.length !== tariff.modules.length || [...tariff.modules].sort().some((m, i) => m !== modules[i])) return { kind: 'blocked', code, reason: 'PACKAGE_MODULES_MISMATCH' };
  if (s.price_basis === 'net' && s.monthly_price_minor === tariff.net_minor) return { kind: 'standard', tariff };
  return { kind: 'individual', code };
}

export function tariffView(d: TariffDecision) {
  if (d.kind === 'standard') {
    const t = d.tariff;
    return { kind: 'standard', package_code: t.code, article_number: t.sku, article_name: t.name, unit: TARIFF_UNIT, net_minor: t.net_minor, tax_minor: t.tax_minor, gross_minor: t.gross_minor };
  }
  return d.kind === 'individual' ? { kind: 'individual', package_code: d.code, reason: 'CONFIRMED_CONTRACT_PRICE' } : { kind: 'blocked', package_code: d.code, reason: d.reason };
}
