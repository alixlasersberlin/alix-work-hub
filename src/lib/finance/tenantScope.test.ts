import { describe, expect, it } from 'vitest';
import { applyTenantScope, resolveTenantScope, unpaidNotAlreadyKnown, unpaidSupplement } from './tenantScope';
import { dedupeInvoiceRows } from './invoice-dedupe';

const DE = { id: 't-de', code: 'DE' };
const AT = { id: 't-at', code: 'AT' };
const base = { loading: false, current: null, allowedTenants: [DE, AT], tenantCount: 2, storedCode: null as string | null };

describe('Gesellschafts-Umfang', () => {
  it('ausgewählter, erlaubter Mandant → genau dieser Mandant', () => {
    expect(resolveTenantScope({ ...base, current: DE })).toEqual({ kind: 'tenant', tenantId: 't-de', key: 't-de' });
  });
  it('keine Auswahl → ausdrückliche Konzernsicht', () => {
    expect(resolveTenantScope(base).kind).toBe('group');
  });
  it('solange die Auswahl lädt oder gleich gesetzt wird, ist der Umfang offen', () => {
    expect(resolveTenantScope({ ...base, loading: true, current: DE }).kind).toBe('pending');
    expect(resolveTenantScope({ ...base, storedCode: 'AT' }).kind).toBe('pending');
    expect(resolveTenantScope({ ...base, allowedTenants: [AT] }).kind).toBe('pending');
  });
  it('nicht erlaubter, doppelt geführter oder kennungsloser Mandant → unbekannt', () => {
    expect(resolveTenantScope({ ...base, current: { id: 't-fremd', code: 'XX' } }).kind).toBe('unknown');
    expect(resolveTenantScope({ ...base, current: DE, allowedTenants: [DE, { ...DE }] }).kind).toBe('unknown');
    expect(resolveTenantScope({ ...base, current: { id: '', code: 'DE' } }).kind).toBe('unknown');
  });
  it('eine gemerkte, aber nicht erlaubte Auswahl hält die Konzernsicht nicht auf', () => {
    expect(resolveTenantScope({ ...base, storedCode: 'XX' }).kind).toBe('group');
  });
  it('begrenzt Abfragen nur bei belegtem Umfang und verweigert sie sonst', () => {
    const q = { filters: [] as string[], eq(c: string, v: string) { this.filters.push(`${c}=${v}`); return this; } };
    expect(applyTenantScope(q, resolveTenantScope({ ...base, current: AT })).filters).toEqual(['tenant_id=t-at']);
    expect(applyTenantScope({ ...q, filters: [] }, resolveTenantScope(base)).filters).toEqual([]);
    expect(() => applyTenantScope(q, resolveTenantScope({ ...base, loading: true }))).toThrow();
    expect(() => applyTenantScope(q, resolveTenantScope({ ...base, current: { id: 'x' } }))).toThrow();
  });
});

describe('Zusatz „offene Posten“ gegen bekannte Rechnungen', () => {
  const known = [{ invoice_number: 'T-1', tenant_id: 't-de' }];
  it('entfällt nur für dieselbe Gesellschaft; die andere Gesellschaft mit gleicher Nummer bleibt', () => {
    const out = unpaidNotAlreadyKnown([{ id: 'de', invoice_number: ' t-1', tenant_id: 't-de' }, { id: 'at', invoice_number: 'T-1', tenant_id: 't-at' }, { id: 'neu', invoice_number: 'T-2', tenant_id: 't-de' }], known);
    expect(out.map((r) => r.id)).toEqual(['at', 'neu']);
  });
  it('entfällt bei unbekannter Gesellschaft auf einer Seite (kein möglicher Doppelposten)', () => {
    expect(unpaidNotAlreadyKnown([{ invoice_number: 'T-1', tenant_id: null }], known)).toEqual([]);
    expect(unpaidNotAlreadyKnown([{ invoice_number: 'T-1', tenant_id: 't-at' }], [{ invoice_number: 'T-1', tenant_id: null }])).toEqual([]);
  });
  it('entfällt bei bereits geführter Original-ID, auch unter anderer Nummer; ohne ID-Treffer zählt Nummer + Gesellschaft', () => {
    const lead = [{ invoice_number: 'T-1', tenant_id: 't-de', zoho_invoice_id: 'Z-1' }];
    const out = unpaidSupplement([
      { id: 'gleicheId', invoice_number: 'T-9', tenant_id: 't-de', invoice_id: ' z-1 ' },
      { id: 'andereGesellschaft', invoice_number: 'T-1', tenant_id: 't-at', invoice_id: 'z-2' },
      { id: 'neu', invoice_number: 'T-3', tenant_id: 't-de', invoice_id: 'z-3' },
    ], lead);
    expect(out.rows.map((r) => r.id)).toEqual(['andereGesellschaft', 'neu']);
    expect(out.withheld).toBe(0);
  });
  it('hält Posten ohne Gesellschaft oder ohne jede Kennung zurück und zählt sie', () => {
    const out = unpaidSupplement([
      { id: 'ohneGesellschaft', invoice_number: 'T-5', tenant_id: null, invoice_id: 'z-5' },
      { id: 'ohneKennung', invoice_number: ' ', tenant_id: 't-de', invoice_id: null },
      { id: 'ok', invoice_number: 'T-6', tenant_id: 't-de', invoice_id: null },
    ], []);
    expect(out.rows.map((r) => r.id)).toEqual(['ok']);
    expect(out.withheld).toBe(2);
  });
  it('zeigt denselben Posten derselben Gesellschaft nur einmal, den der anderen Gesellschaft zusätzlich', () => {
    const out = unpaidSupplement([
      { id: 'a', invoice_number: 'T-7', tenant_id: 't-de', invoice_id: 'z-7' },
      { id: 'b', invoice_number: 'T-7', tenant_id: 't-de', invoice_id: 'z-7b' },
      { id: 'c', invoice_number: 'T-8', tenant_id: 't-de', invoice_id: 'z-7' },
      { id: 'd', invoice_number: 'T-7', tenant_id: 't-at', invoice_id: 'z-70' },
    ], []);
    expect(out.rows.map((r) => r.id)).toEqual(['a', 'd']);
  });
  it('die Listen-Deduplizierung trennt nach Mandant, auch wenn der offene Posten kein Quellsystem nennt', () => {
    const rows = dedupeInvoiceRows([
      { id: 'inv', invoice_number: 'T-1', source: 'invoice' as const, source_system: 'test_de', tenant_id: 't-de' },
      { id: 'unp', invoice_number: 'T-1', source: 'unpaid' as const, source_system: null, tenant_id: 't-at' },
      { id: 'rec', invoice_number: 'T-1', source: 'recurring' as const, source_system: 'test_de', tenant_id: 't-de' },
    ]);
    expect(rows.map((r) => r.id).sort()).toEqual(['inv', 'unp']);
  });
});
