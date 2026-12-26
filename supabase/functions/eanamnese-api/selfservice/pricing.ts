// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/pricing.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// ENTWURF – nicht bereitgestellt. Preise der Selfservice-Verträge.
// Der Katalogpreis (bestehende Zuordnung in eanamnese-api/tariffs.ts, nur gelesen) bleibt unverändert;
// der Rabatt ist eine ausgewiesene vertragliche Rabattierung auf der Rechnungsposition.
import { TARIFFS } from '../tariffs.ts';
import { DISCOUNTED_PERIODS, type Mode } from './schedule.ts';

export const DISCOUNT_BASIS_POINTS = 500;
export const VAT_BASIS_POINTS = 1900;
/** Kaufmännische Rundung nicht negativer Ganzzahlen, ohne Gleitkomma (wie rules.ts). */
export const roundDiv = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b));

export type PeriodPrice = {
  tariff_code: string; sku: string; name: string; installment_no: number; discounted: boolean;
  list_net_minor: number; discount_net_minor: number; net_minor: number; tax_minor: number; gross_minor: number;
};
export const tariffOf = (code: string) => (Object.hasOwn(TARIFFS, code) ? TARIFFS[code] : null);

/** Preis des bezahlten Vertragsmonats k (0-basiert): nur Direktstart, nur die ersten 12 bezahlten Monate rabattiert. */
export function periodPrice(code: string, mode: Mode, k: number): PeriodPrice | null {
  const t = tariffOf(code);
  if (!t || !Number.isInteger(k) || k < 0) return null;
  const discounted = mode === 'direct' && k < DISCOUNTED_PERIODS;
  const net = discounted ? roundDiv(t.net_minor * (10000 - DISCOUNT_BASIS_POINTS), 10000) : t.net_minor;
  const tax = roundDiv(net * VAT_BASIS_POINTS, 10000);
  return {
    tariff_code: t.code, sku: t.sku, name: t.name, installment_no: k + 1, discounted,
    list_net_minor: t.net_minor, discount_net_minor: t.net_minor - net, net_minor: net, tax_minor: tax, gross_minor: net + tax,
  };
}

const de = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const eur = (minor: number) => `${Math.floor(minor / 100)},${String(minor % 100).padStart(2, '0')} €`;
const lastDay = (endExclusive: string) => new Date(Date.parse(`${endExclusive}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Die eine Rechnungsposition: Listenpreis als Einzelpreis, Rabatt als eigener ausgewiesener Betrag (Felder wie _shared/line-discount). */
export function invoiceLine(p: PeriodPrice, periodStart: string, periodEndExclusive: string) {
  const period = `Vertragsmonat ${de(periodStart)} – ${de(lastDay(periodEndExclusive))}`;
  const discount = p.discounted
    ? ` · Listenpreis ${eur(p.list_net_minor)} abzgl. vertraglichem Selfservice-Rabatt ${eur(p.discount_net_minor)} (5 %, Rate ${p.installment_no} von ${DISCOUNTED_PERIODS})`
    : '';
  return {
    name: p.name, sku: p.sku, unit: 'Monat', quantity: 1, rate: p.list_net_minor / 100,
    discount_mode: 'eur', discount_value: p.discount_net_minor / 100, discount: p.discount_net_minor / 100,
    amount: p.net_minor / 100, description: period + discount,
  };
}
