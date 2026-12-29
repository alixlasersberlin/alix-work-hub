import { describe, expect, it } from 'vitest';
import { dedupeInvoiceRows } from './invoice-dedupe';

const r = (id: string, invoice_number: string | null, source: 'invoice' | 'recurring' | 'unpaid', source_system: string | null = 'test_de') => ({ id, invoice_number, source, source_system });
const ids = (rows: { id: string }[]) => rows.map((x) => x.id).sort();

describe('Deduplizierung der Rechnungsliste', () => {
  it('zeigt dieselbe Rechnung derselben Gesellschaft einmal und bevorzugt die reguläre Quelle', () => {
    expect(ids(dedupeInvoiceRows([r('rec', 'T-1', 'recurring'), r('inv', ' t-1 ', 'invoice'), r('unp', 'T-1', 'unpaid', null)]))).toEqual(['inv']);
  });
  it('trennt gleiche Rechnungsnummern verschiedener Gesellschaften', () => {
    expect(ids(dedupeInvoiceRows([r('de', 'T-1', 'invoice', 'test_de'), r('at', 'T-1', 'recurring', 'test_at'), r('at2', 'T-1', 'invoice', 'test_at')]))).toEqual(['at2', 'de']);
  });
  it('behält Zeilen ohne Rechnungsnummer vollständig', () => {
    expect(ids(dedupeInvoiceRows([r('a', null, 'invoice'), r('b', '', 'recurring'), r('c', null, 'unpaid', null)]))).toEqual(['a', 'b', 'c']);
  });
  it('fasst wie bisher über die Nummer zusammen, wenn eine Seite keine Quelle nennt', () => {
    expect(ids(dedupeInvoiceRows([r('unp', 'T-2', 'unpaid', null), r('rec', 'T-2', 'recurring', 'test_de')]))).toEqual(['rec']);
  });
});
