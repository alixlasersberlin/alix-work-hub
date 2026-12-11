import type { OfferSnapshot } from '@/lib/offers-store';
import { offerSalesAdvisor } from './offer-advisor';

export const offerExportHeaders = ['Angebotsnr.', 'Datum', 'Kunde', 'E-Mail', 'Telefon', 'Verkaufsberater', 'Positionen', 'NISV enthalten', 'Preis (brutto)', 'Enthaltene MwSt.'];

/** Per-offer data the lean list does not load: fetched only for the selected offers. */
export type OfferExportDetail = { phone?: string | null; lines?: unknown };

type Line = { name?: unknown; sku?: unknown; description?: unknown };

const asLines = (lines: unknown): Line[] => (Array.isArray(lines) ? lines.filter(l => l && typeof l === 'object') as Line[] : []);

/** True when any position names the NISV training in its name, article number or description. */
export function offerHasNisv(lines: unknown) {
  return asLines(lines).some(l => [l.name, l.sku, l.description].some(v => typeof v === 'string' && /nisv/i.test(v)));
}

export function selectedVisibleOffers(offers: OfferSnapshot[], selected: ReadonlySet<string>) {
  return offers.filter(o => selected.has(o.offerNumber));
}

const money = (n: unknown) => (Number(n) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

export function offerExportRows(offers: OfferSnapshot[], details: Record<string, OfferExportDetail | undefined>): string[][] {
  return offers.map(o => {
    const d = details[o.offerNumber];
    const lines = asLines(d?.lines);
    return [
      o.offerNumber,
      o.offerDate ? new Date(o.offerDate).toLocaleDateString('de-DE') : '',
      o.customer?.company_name || o.customer?.contact_name || '',
      o.customer?.email || '',
      (d?.phone || o.customer?.phone || '').trim(),
      offerSalesAdvisor(o) || 'Nicht angegeben',
      String(lines.length),
      offerHasNisv(lines) ? 'Ja' : 'Nein',
      money(o.totals?.gross),
      money(o.totals?.tax),
    ];
  });
}
