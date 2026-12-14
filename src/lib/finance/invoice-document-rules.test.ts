import { describe, expect, it } from 'vitest';
import { invoiceToday, addInvoiceDays, CONFIRMED_INVOICE_COMPANY, pdfBytes } from './invoice-document-rules';
import { invoiceArchivePath, invoiceMailSource } from '../../../supabase/functions/_shared/invoice-document-rules';
import { preserveInvoicePdf, readInvoicePdf } from '../../../supabase/functions/_shared/invoice-pdf-archive';
const id = '00000000-0000-0000-0000-000000000001';
const pdf = (text: string) => btoa(`%PDF-1.7\n${text}`);
function store(existing?: string, fail = false) {
  let saved = existing; let writes = 0;
  const db = { storage: { from: () => ({
    download: async () => saved ? { data: { arrayBuffer: async () => Uint8Array.from(atob(saved), c => c.charCodeAt(0)).buffer } } : { error: { statusCode: '404', message: 'Object not found' } },
    upload: async (_path: string, bytes: Uint8Array, options: any) => {
      expect(options.upsert).toBe(false); writes++;
      if (fail) return { error: new Error('synthetic failure') };
      saved = btoa(String.fromCharCode(...bytes)); return { error: null };
    },
  }) } };
  return { db, writes: () => writes, saved: () => saved };
}
describe('Freigegebene Rechnungsregeln', () => {
  it('verwendet den Berliner Tag kurz nach Mitternacht im Winter', () => expect(invoiceToday(new Date('2026-12-10T23:05:00Z'))).toBe('2026-12-11'));
  it('verwendet den Berliner Tag kurz nach Mitternacht im Sommer', () => expect(invoiceToday(new Date('2026-06-10T22:05:00Z'))).toBe('2026-06-11'));
  it('behält den Tag vor Berliner Mitternacht und addiert Kalendertage über Zeitwechsel', () => {
    expect(invoiceToday(new Date('2026-12-10T22:59:00Z'))).toBe('2026-12-10');
    expect(addInvoiceDays('2026-03-28', 2)).toBe('2026-03-30');
  });
  it('nutzt bestätigte GmbH-Stammdaten ohne unbestätigte Bank- oder Steuerkennung', () => {
    expect(CONFIRMED_INVOICE_COMPANY).toMatchObject({ name: 'Alix Lasers GmbH', street: 'Zeppelinstraße 3', city: '12529 Schönefeld', director: 'Tran Thi Thuy Huong' });
    expect('iban' in CONFIRMED_INVOICE_COMPANY).toBe(false); expect('vatId' in CONFIRMED_INVOICE_COMPANY).toBe(false);
  });
  it('weist fehlende, beschädigte oder als PDF ausgegebene Textdateien ab', () => {
    for (const value of ['', '*bad', btoa('no PDF')]) expect(() => pdfBytes(value)).toThrow();
    expect(new TextDecoder().decode(pdfBytes(pdf('invoice')))).toContain('%PDF-');
  });
  it('bewahrt dieselben Bytes beim Speichern und späteren Abruf', async () => {
    const s = store(); const first = pdf('first issued invoice');
    expect(await preserveInvoicePdf(s.db, 'zoho_invoices', id, first)).toBe(first);
    expect(await readInvoicePdf(s.db, 'zoho_invoices', id)).toBe(first);
    expect(s.writes()).toBe(1);
  });
  it('ersetzt eine vorhandene Datei nie durch eine neue Vorlage', async () => {
    const first = pdf('original'); const s = store(first);
    expect(await preserveInvoicePdf(s.db, 'zoho_invoices', id, pdf('changed template'))).toBe(first);
    expect(s.writes()).toBe(0);
  });
  it('bricht bei Archivfehler ab statt Versand freizugeben', async () => {
    const s = store(undefined, true);
    await expect(preserveInvoicePdf(s.db, 'zoho_invoices', id, pdf('invoice'))).rejects.toThrow('Keine E-Mail versendet');
    expect(s.saved()).toBeUndefined();
  });
  it('trennt gleiche Kennungen aus verschiedenen Rechnungstabellen', () => {
    expect(invoiceArchivePath('zoho_invoices', id)).not.toBe(invoiceArchivePath('zoho_recurring_invoices', id));
    expect(() => invoiceArchivePath('zoho_invoices', '../other')).toThrow();
  });
});

describe('Rechnungsquelle beim Mailversand', () => {
  it('lässt Offene-Posten-Zeilen zu, aber ohne Original-Ablage', () => {
    expect(invoiceMailSource('zoho_unpaid_invoices')).toEqual({ table: 'zoho_unpaid_invoices', columns: 'id,status', archive: false });
  });
  it('archiviert weiter für Rechnungen und wiederkehrende Rechnungen', () => {
    expect(invoiceMailSource(undefined)?.table).toBe('zoho_invoices');
    expect(invoiceMailSource('zoho_invoices')?.archive).toBe(true);
    expect(invoiceMailSource('zoho_recurring_invoices')?.archive).toBe(true);
  });
  it('weist unbekannte Tabellen ab', () => {
    expect(invoiceMailSource('customers')).toBeNull();
    expect(invoiceMailSource('auth.users')).toBeNull();
  });
});
