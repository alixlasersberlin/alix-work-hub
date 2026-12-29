import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Unit-Test mit nachgebildeter Datenbank und erfundenen Daten: Richtung und Gesellschaft der Zuordnungsvorschläge. */
const db = vi.hoisted(() => ({
  tx: {} as any, account: null as any, tenants: [] as any[],
  invoices: [] as any[], recurring: [] as any[], orders: [] as any[],
  reads: [] as { table: string; filters: Record<string, any> }[],
  registry: [] as any[], registryError: false,
}));

vi.mock('@/integrations/supabase/client', () => {
  const from = (table: string) => {
    const f: Record<string, any> = {};
    const rows = () => {
      db.reads.push({ table, filters: { ...f } });
      // Die Sicht enthält die Originalzeilen ohne registrierte Dubletten.
      const src = table === 'zoho_invoices' ? db.invoices : table === 'zoho_recurring_invoices' ? db.recurring : table === 'zoho_recurring_invoices_operational' ? db.recurring.filter(r => !db.registry.some(d => d.duplicate_recurring_id === r.id)) : table === 'invoice_duplicate_registry' ? db.registry : table === 'orders' ? db.orders : table === 'tenants' ? db.tenants : [];
      return src.filter(r => Object.entries(f).every(([k, v]) => k.startsWith('_') ? true : Array.isArray(v) ? v.includes(r[k]) : r[k] === v));
    };
    const api: any = {
      select: () => api, eq: (k: string, v: any) => { if (k !== 'accounting_region') f[k] = v; return api; },
      in: (k: string, v: any) => { f[k] = v; return api; }, gt: () => api, not: () => api, order: () => api, limit: () => api, or: () => api,
      range: (a: number) => Promise.resolve({ data: a === 0 ? rows() : [], error: null }),
      maybeSingle: async () => ({ data: table === 'bank_transactions' ? (db.tx.id === f.id ? { ...db.tx } : null) : table === 'bank_accounts' ? (db.account?.id === f.id ? { ...db.account } : null) : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve(table === 'invoice_duplicate_registry' && db.registryError ? { data: null, error: { message: 'permission denied' } } : { data: rows(), error: null }).then(ok, fail),
    };
    return api;
  };
  return { supabase: { from } };
});
vi.mock('./rules', () => ({ loadMatchRules: async () => new Map([['name:studiobeispiel', { customer_id: 'c9' }]]), payerKey: () => 'name:studiobeispiel' }));

import { clearSuggestionCache, freshSuggestions, loadOpenInvoices, scoreColor, scoreInvoices } from './matching';
import { incomingProblem, loadPaymentScope, reviewStoredMatches, tenantForOrderSource, unverifiedSuggestionIds, verifiedTenant } from './paymentScope';

const DE = 'tenant-de', AT = 'tenant-at';
const tenants = [{ id: DE, code: 'DE', zoho_source_system: 'zoho_t1', is_active: true }, { id: AT, code: 'AT', zoho_source_system: 'zoho_t2', is_active: true }];
const txRow = (o: Record<string, unknown> = {}) => ({ id: 't1', status: 'offen', is_duplicate: false, is_return_debit: false, amount: 500, currency: 'EUR', transaction_type: 'eingang', tenant_id: DE, company_id: DE, bank_account_id: 'a1', sender_receiver_name: 'Studio Beispiel', purpose: 'Rechnung RE-2026-0100', ...o });
const inv = (o: Record<string, unknown> = {}) => ({ id: 'i-de', tenant_id: DE, invoice_number: 'RE-2026-0100', reference_number: null, customer_id: 'c9', customer_name: 'Studio Beispiel', invoice_date: '2020-01-01', due_date: null, currency: 'EUR', total: 500, balance: 500, status: 'sent', payment_status: 'unpaid', ...o });

beforeEach(() => {
  clearSuggestionCache();
  db.tx = txRow(); db.account = { id: 'a1', tenant_id: DE, company_id: DE, active: true };
  db.tenants = tenants; db.reads = [];
  db.invoices = [inv(), inv({ id: 'i-at', tenant_id: AT }), inv({ id: 'i-null', tenant_id: null, invoice_number: 'GEB-2026-0999' })];
  db.recurring = [];
  db.registry = []; db.registryError = false;
  db.orders = [
    { id: 'o-de', source_system: 'zoho_t1', order_number: 'SO-1', total_amount: 500, finance_open_amount: 500 },
    { id: 'o-at', source_system: 'zoho_t2', order_number: 'SO-2', total_amount: 500, finance_open_amount: 500 },
    { id: 'o-int', source_system: 'internal', order_number: 'SO-3', total_amount: 500, finance_open_amount: 500 },
    { id: 'o-unk', source_system: 'zoho_unknown', order_number: 'SO-4', total_amount: 500, finance_open_amount: 500 },
    { id: 'o-none', source_system: null, order_number: 'SO-5', total_amount: 500, finance_open_amount: 500 },
  ];
});

describe('Zahlungsrichtung', () => {
  it('bewertet einen Ausgang nie gegen Kundenrechnungen – auch nicht bei exakt passendem Betrag und Rechnungsnummer', () => {
    expect(scoreInvoices(txRow({ amount: -500, transaction_type: 'ausgang' }), [inv() as any])).toEqual([]);
    expect(scoreInvoices(txRow({ amount: -500 }), [inv() as any])).toEqual([]);
    expect(scoreInvoices(txRow({ amount: 500, transaction_type: 'ausgang' }), [inv() as any])).toEqual([]);
  });

  it('bewertet Betrag 0, NaN und fehlenden Betrag nicht', () => {
    for (const amount of [0, NaN, null, undefined, 'x', Infinity]) expect(scoreInvoices(txRow({ amount }) as any, [inv() as any])).toEqual([]);
  });

  it('lässt eine legitime Teilzahlung als Eingang weiter zu', () => {
    const [best] = scoreInvoices(txRow({ amount: 200, purpose: 'Abschlag RE-2026-0100' }), [inv() as any]);
    expect(best.invoice.id).toBe('i-de');
    expect(best.reasons).toContain('Teilzahlung möglich');
  });

  it('benennt den Grund je Fall', () => {
    expect(incomingProblem(txRow())).toBeNull();
    expect(incomingProblem(txRow({ amount: -1, transaction_type: 'ausgang' }))).toContain('Zahlungsausgang');
    expect(incomingProblem(txRow({ transaction_type: 'ausgang' }))).toContain('widerspricht');
    expect(incomingProblem(txRow({ transaction_type: null }))).toContain('widerspricht');
    expect(incomingProblem(txRow({ is_return_debit: true }))).toContain('Rücklastschrift');
    expect(incomingProblem(txRow({ is_duplicate: true }))).toContain('Dublette');
    expect(incomingProblem(txRow({ currency: 'USD' }))).toContain('Währung');
    expect(incomingProblem(txRow({ amount: '' }))).toContain('nicht belegt');
  });
});

describe('Gesellschaft des Bankkontos', () => {
  it('gilt nur bei übereinstimmendem Bankkonto und Umsatz als belegt', () => {
    expect(verifiedTenant(db.tx, db.account)).toBe(DE);
    expect(verifiedTenant(db.tx, null)).toBeNull();
    expect(verifiedTenant({ ...db.tx, tenant_id: null }, db.account)).toBeNull();
    expect(verifiedTenant(db.tx, { ...db.account, tenant_id: AT })).toBeNull();
    expect(verifiedTenant(db.tx, { ...db.account, company_id: ' ' })).toBeNull();
    expect(verifiedTenant({ ...db.tx, company_id: AT }, db.account)).toBeNull();
    expect(verifiedTenant(db.tx, { ...db.account, active: false })).toBeNull();
  });

  it('ordnet Aufträge nur über eine eindeutige Quelle zu', () => {
    expect(tenantForOrderSource(tenants, 'zoho_t1')).toBe(DE);
    expect(tenantForOrderSource(tenants, 'zoho_t2')).toBe(AT);
    expect(tenantForOrderSource(tenants, 'internal')).toBe(DE);
    expect(tenantForOrderSource(tenants, 'zoho_unknown')).toBeNull();
    expect(tenantForOrderSource(tenants, null)).toBeNull();
    expect(tenantForOrderSource(tenants, '  ')).toBeNull();
    expect(tenantForOrderSource([...tenants, { id: 'x', code: 'X', zoho_source_system: 'zoho_t1' }], 'zoho_t1')).toBeNull();
    expect(tenantForOrderSource([tenants[1]], 'internal')).toBeNull();
  });

  it('lädt ohne belegte Gesellschaft gar keine Belege und sonst nur die eigenen', async () => {
    expect(await loadOpenInvoices('EU', { tenantId: null, tenants })).toEqual([]);
    expect(db.reads).toHaveLength(0);
    const list = await loadOpenInvoices('EU', { tenantId: DE, tenants });
    expect(list.map(i => i.id).sort()).toEqual(['i-de', 'o-de', 'o-int']);
    expect(db.reads.filter(r => r.table.startsWith('zoho_')).every(r => r.filters.tenant_id === DE)).toBe(true);
  });

  it('schlägt bei gleicher Rechnungsnummer in zwei Gesellschaften nur die Rechnung der Kontogesellschaft vor', async () => {
    const scope = await loadPaymentScope('t1');
    const live = await freshSuggestions(db.tx, 'EU', scope);
    expect(live.filter(m => m.invoice_id).map(m => m.invoice_id)).toEqual(['i-de']);
    expect(scoreColor(live[0].matching_score)).toBe('gruen');
  });

  it('liest nach einem Kontowechsel nicht die zwischengespeicherten Belege der anderen Gesellschaft', async () => {
    const de = await freshSuggestions(db.tx, 'EU', await loadPaymentScope('t1'));
    db.tx = txRow({ tenant_id: AT, company_id: AT, bank_account_id: 'a2' }); db.account = { id: 'a2', tenant_id: AT, company_id: AT, active: true };
    const at = await freshSuggestions(db.tx, 'EU', await loadPaymentScope('t1'));
    expect(de.filter(m => m.invoice_id).map(m => m.invoice_id)).toEqual(['i-de']);
    expect(at.filter(m => m.invoice_id).map(m => m.invoice_id)).toEqual(['i-at']);
    expect(at.filter(m => m.order_id).map(m => m.order_id)).toEqual(['o-at']);
  });

  it('gibt für Ausgang, Rücklastschrift und unklare Gesellschaft keinen Vorschlag aus', async () => {
    for (const change of [{ amount: -500, transaction_type: 'ausgang' }, { is_return_debit: true }, { tenant_id: null }, { company_id: 'andere' }]) {
      db.tx = txRow(change);
      const scope = await loadPaymentScope('t1');
      expect(scope.problem).toBeTruthy();
      expect(await freshSuggestions({ ...txRow(), status: 'sicher' }, 'EU', scope)).toEqual([]);
    }
  });

  it('verwendet den gespeicherten Umsatz statt der Bildschirmkopie', async () => {
    db.tx = txRow({ amount: 200, purpose: 'Abschlag RE-2026-0100' });
    const live = await freshSuggestions(txRow({ amount: 500 }), 'EU', await loadPaymentScope('t1'));
    expect(live[0].suggested_amount).toBe(200);
  });
});

describe('gespeicherte Vorschläge (nur lesend)', () => {
  const stored = [
    { id: 'm1', invoice_id: 'i-de', matching_score: 96 }, { id: 'm2', invoice_id: 'i-at', matching_score: 96 },
    { id: 'm3', invoice_id: 'i-null', matching_score: 96 }, { id: 'm4', invoice_id: 'fehlt', matching_score: 80 },
    { id: 'm5', order_id: 'o-de' }, { id: 'm6', order_id: 'o-at' }, { id: 'm7', order_id: 'o-unk' }, { id: 'm8' },
  ];

  it('bietet nur Vorschläge der belegten Gesellschaft an und nennt sonst den Grund', async () => {
    const checked = await reviewStoredMatches(await loadPaymentScope('t1'), stored);
    expect(checked.filter(m => !m.review).map(m => m.id)).toEqual(['m1', 'm5']);
    expect(checked.find(m => m.id === 'm2').review).toContain('anderen Gesellschaft');
    expect(checked.find(m => m.id === 'm3').review).toContain('nicht belegt');
    expect(checked.find(m => m.id === 'm7').review).toContain('nicht belegt');
    expect(checked).toHaveLength(stored.length);
  });

  it('kennzeichnet alle gespeicherten Vorschläge eines Ausgangs als ungültig', async () => {
    db.tx = txRow({ amount: -500, transaction_type: 'ausgang', status: 'sicher', matching_score: 96 });
    const checked = await reviewStoredMatches(await loadPaymentScope('t1'), stored);
    expect(checked.every(m => String(m.review).includes('Zahlungsausgang'))).toBe(true);
  });

  it('zeigt in der Liste Einzelprüfung statt sicher für Ausgänge und unklare Gesellschaft', async () => {
    const rows = [
      txRow({ id: 'ok', status: 'sicher', matched_invoice_id: 'i-de' }),
      txRow({ id: 'neg', status: 'sicher', amount: -45, transaction_type: 'ausgang', matched_invoice_id: 'i-de' }),
      txRow({ id: 'negv', status: 'vorschlag', amount: -45, transaction_type: 'ausgang' }),
      txRow({ id: 'null', status: 'sicher', matched_invoice_id: 'i-null' }),
      txRow({ id: 'foreign', status: 'sicher', matched_invoice_id: 'i-at' }),
      txRow({ id: 'noacc', status: 'sicher', matched_invoice_id: 'i-de', bank_account_id: 'unbekannt' }),
      txRow({ id: 'order', status: 'sicher', matched_invoice_id: null }),
      txRow({ id: 'open', status: 'offen', amount: -10, transaction_type: 'ausgang' }),
      txRow({ id: 'vor', status: 'vorschlag' }),
    ];
    const flagged = await unverifiedSuggestionIds(rows, [db.account]);
    expect([...flagged].sort()).toEqual(['foreign', 'neg', 'negv', 'noacc', 'null', 'order']);
  });
});

describe('Registrierte Dubletten periodischer Rechnungen', () => {
  const DUP = '11111111-1111-4111-8111-111111111111', KEEP = '22222222-2222-4222-8222-222222222222';
  beforeEach(() => {
    db.invoices = [];
    db.recurring = [inv({ id: DUP, invoice_number: 'RA-2026-12-0001' }), inv({ id: KEEP, invoice_number: 'RA-2026-12-0002' })];
    db.registry = [{ duplicate_recurring_id: DUP, canonical_invoice_id: KEEP }];
  });

  it('lädt offene periodische Rechnungen nur aus der Sicht – die Dublette ist kein Kandidat', async () => {
    const open = await loadOpenInvoices('EU', { tenantId: DE, tenants });
    expect(open.filter(o => o.source === 'recurring').map(o => o.id)).toEqual([KEEP]);
    expect(db.reads.some(r => r.table === 'zoho_recurring_invoices')).toBe(false);
    expect(db.reads.some(r => r.table === 'zoho_recurring_invoices_operational')).toBe(true);
  });

  it('bietet einen gespeicherten Vorschlag auf die Dublette nicht mehr an, die führende Rechnung bleibt gültig', async () => {
    const scope = await loadPaymentScope('t1');
    const [dup, keep] = await reviewStoredMatches(scope, [{ id: 'm1', invoice_id: DUP }, { id: 'm2', invoice_id: KEEP }]);
    expect(dup.review).toContain('Dublette registriert');
    expect(keep.review).toBeNull();
  });

  it('bricht bei nicht lesbarem Verzeichnis ab statt den Vorschlag als gültig zu zeigen', async () => {
    db.registryError = true;
    const scope = await loadPaymentScope('t1');
    await expect(reviewStoredMatches(scope, [{ id: 'm1', invoice_id: DUP }])).rejects.toThrow();
  });
});
