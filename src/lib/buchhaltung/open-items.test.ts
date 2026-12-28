import { describe, expect, it } from 'vitest';
import { companyLabel, issuerVerified, crossSourceDuplicateIds, filterOpenItems, groupByCustomer, itemState, summarizeOpenItems, toCents, type OpenItem } from './open-items';

const item = (o: Partial<OpenItem>): OpenItem => ({
  id: Math.random().toString(36), invoice_number: 'RE-1', legal_invoice_number: null, customer_id: 'c1', customer_name: 'Studio A',
  invoice_date: '2026-11-01', due_date: '2026-11-15', total: 100, balance: 100, paid: 0, currency: 'EUR', status: 'sent',
  payment_status: null, source_system: 'zoho_eu_1', days_overdue: 10, dunning_level: 0, case_active: false, case_reason: null,
  plan_id: null, escalation_stage: null, ...o,
});
const none = { company: '', currency: '', state: 'alle', due: 'alle', q: '' } as const;

describe('Offene Rechnungen – Summen', () => {
  it('rechnet in Cent ohne Rundungsdrift', () => {
    const rows = Array.from({ length: 10 }, () => item({ total: 0.1, balance: 0.1 }));
    expect(summarizeOpenItems(rows)[0].openCents).toBe(100);
    expect(toCents('19.99')).toBe(1999);
    expect(toCents(null)).toBe(0);
  });

  it('trennt Gesellschaft und Währung strikt', () => {
    const groups = summarizeOpenItems([
      item({ balance: 100, currency: 'EUR' }), item({ balance: 50, currency: 'CHF' }),
      item({ balance: 30, currency: 'EUR', source_system: 'zoho_eu_2' }),
    ]);
    expect(groups.map(g => [g.company, g.currency, g.openCents])).toEqual([
      ['zoho_eu_2', 'EUR', 3000], ['zoho_eu_1', 'CHF', 5000], ['zoho_eu_1', 'EUR', 10000],
    ]);
  });

  it('zählt Teilzahlung als gezahlt und nur den Rest als offen', () => {
    const [g] = summarizeOpenItems([item({ total: 1000, balance: 400, paid: 600 })]);
    expect([g.totalCents, g.paidCents, g.openCents]).toEqual([100000, 60000, 40000]);
  });

  it('zählt nicht fällige Rechnungen nicht als überfällig', () => {
    const [g] = summarizeOpenItems([item({ days_overdue: -5 }), item({ days_overdue: 3, balance: 20 })]);
    expect([g.overdueCount, g.overdueCents]).toEqual([1, 2000]);
  });
});

describe('Offene Rechnungen – Gesellschaft nur wenn belegt', () => {
  it('weist nur die beiden Zoho-Organisationen als Gesellschaft aus', () => {
    expect(['zoho_eu_1', 'zoho_eu_2'].map(issuerVerified)).toEqual([true, true]);
    expect(['internal', 'manual', 'alixsmart', 'shopify:0213c2-4.myshopify.com', '', null].map(issuerVerified)).toEqual([false, false, false, false, false, false]);
  });
  it('benennt andere Herkunft als Quelle und nie als Gesellschaft', () => {
    for (const s of ['internal', 'manual', 'alixsmart', 'shopify:x.myshopify.com', 'neu']) expect(companyLabel(s)).toMatch(/^Quelle: /);
    expect(companyLabel(null)).toBe('Quelle unbekannt');
  });
  it('führt ungeklärte Quellen als eigene Gruppen hinter den Gesellschaften und zählt sie nicht dazu', () => {
    const groups = summarizeOpenItems([
      item({ balance: 10, source_system: 'internal' }), item({ balance: 20, source_system: 'zoho_eu_1' }),
      item({ balance: 5, source_system: 'manual' }), item({ balance: 7, source_system: 'zoho_eu_2' }),
    ]);
    expect(groups.map(g => [g.company, g.openCents])).toEqual([['zoho_eu_2', 700], ['zoho_eu_1', 2000], ['internal', 1000], ['manual', 500]]);
  });
});

describe('Offene Rechnungen – Dubletten zwischen Quellen', () => {
  it('kennzeichnet gleiche Nummer in zwei Quellen, ohne Summen zu verändern', () => {
    const a = item({ id: 'a', invoice_number: 'INV-100', source_system: 'zoho_eu_1' });
    const b = item({ id: 'b', invoice_number: 'inv-100 ', source_system: 'internal' });
    const c = item({ id: 'c', invoice_number: 'INV-200' });
    expect([...crossSourceDuplicateIds([a, b, c])].sort()).toEqual(['a', 'b']);
    expect(summarizeOpenItems([a, b, c]).reduce((s, g) => s + g.count, 0)).toBe(3);
  });

  it('wertet gleiche Nummer in derselben Quelle oder anderer Währung nicht als Quellen-Dublette', () => {
    expect(crossSourceDuplicateIds([item({ id: 'a' }), item({ id: 'b' })]).size).toBe(0);
    expect(crossSourceDuplicateIds([item({ id: 'a' }), item({ id: 'b', source_system: 'internal', currency: 'CHF' })]).size).toBe(0);
  });
});

describe('Offene Rechnungen – Filter und Gruppen', () => {
  const rows = [
    item({ id: '1', customer_name: 'Studio A', days_overdue: 12, dunning_level: 2 }),
    item({ id: '2', customer_name: 'Beauty B', customer_id: 'c2', days_overdue: -3, paid: 10 }),
    item({ id: '3', customer_name: 'Beauty B', customer_id: 'c2', currency: 'CHF', case_active: true }),
    item({ id: '4', source_system: 'zoho_eu_2', escalation_stage: 'anwalt' }),
  ];
  it('filtert nach Gesellschaft, Fälligkeit, Status und Suche', () => {
    expect(filterOpenItems(rows, { ...none, company: 'zoho_eu_2' }).map(r => r.id)).toEqual(['4']);
    expect(filterOpenItems(rows, { ...none, due: 'faellig7' }).map(r => r.id)).toEqual(['2']);
    expect(filterOpenItems(rows, { ...none, state: 'gemahnt' }).map(r => r.id)).toEqual(['1']);
    expect(filterOpenItems(rows, { ...none, state: 'klaerung' }).map(r => r.id)).toEqual(['3']);
    expect(filterOpenItems(rows, { ...none, q: 'beauty', currency: 'EUR' }).map(r => r.id)).toEqual(['2']);
  });
  it('gruppiert je Gesellschaft, Kunde und Währung getrennt', () => {
    expect(groupByCustomer(rows)).toHaveLength(4);
  });
  it('zeigt Mahnsperren und Übergaben als Status', () => {
    expect(rows.map(itemState)).toEqual(['Überfällig', 'Teilbezahlt', 'In Klärung', 'Anwalt']);
    expect(itemState(item({ plan_id: 'p', days_overdue: 30 }))).toBe('Ratenvereinbarung');
  });
});
