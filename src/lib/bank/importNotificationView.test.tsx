import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BankImport from '@/pages/Finance/Kontoauszuege/Import';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), insert: vi.fn(), parse: vi.fn(), warnings: [] as string[] }));
vi.mock('@/contexts/AccountingRegionContext', () => ({ useAccountingRegion: () => ({ region: 'EU' }) }));
vi.mock('@/lib/bank/api', () => ({ listBankAccounts: async () => [{ id: 'account-a', active: true,
  bank_name: 'Testbank', account_name: 'Prüfkonto', currency: 'EUR' }, { id: 'account-b', active: true,
  bank_name: 'Andere Testbank', account_name: 'Zweites Prüfkonto', currency: 'EUR' }], logBank: vi.fn() }));
vi.mock('@/lib/bank/importNotification', async importOriginal => ({
  ...await importOriginal<object>(), bankFileFingerprint: async () => 'f'.repeat(64),
}));
vi.mock('@/lib/bank/parse', async importOriginal => ({
  ...await importOriginal<object>(), duplicateHash: async () => 'hash',
  parseBankFile: async () => mocks.parse.getMockImplementation() ? mocks.parse() : ({ format: 'csv', needsMapping: false, warnings: mocks.warnings, requiresReview: false,
    transactions: [{ amount: -464.33, currency: 'EUR', booking_date: '2026-12-28',
      booking_text: 'REJECT', raw_data: {} }] }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: mocks.invoke }, auth: { getUser: vi.fn() }, storage: { from: vi.fn() },
  from: () => {
    const q: any = { select: () => q, eq: () => q, in: () => q, limit: () => q,
      insert: mocks.insert, then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve) };
    return q;
  },
} }));
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.parse.mockReset(); });
describe('Prüfbenachrichtigung aus der echten Bankimport-Ansicht', () => {
  it('meldet REJECT in der Vorschau ohne Import oder Zahlung', async () => {
    mocks.invoke.mockResolvedValue({ data: { state: 'accepted' }, error: null });
    const { container } = render(<BankImport />);
    await screen.findByRole('option', { name: /^Testbank/ });
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: { files: [new File(['REJECT'], 'Outbank.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('bank-import-notify', {
      body: { accountId: 'account-a', fingerprint: 'f'.repeat(64), summary: {
        rows: 1, duplicates: 0, invalid: 0, reviewRows: 0, returnDebits: 1,
        parserWarnings: 0, requiresReview: false, partial: false,
      } },
    }));
    expect(await screen.findByRole('status')).toHaveTextContent('Zustellung noch nicht bestätigt');
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it('zeigt einen Versandfehler und erhält die Vorschau ohne Wiederholung', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: new Error('not deployed') });
    const { container } = render(<BankImport />);
    await screen.findByRole('option', { name: /^Testbank/ });
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: { files: [new File(['REJECT'], 'Outbank.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('E-Mail-Hinweis nicht bestätigt'));
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it.each([
    ['accepted', 'bereits vom E-Mail-Anbieter angenommen'],
    ['unconfirmed', 'Vorheriger E-Mail-Versand unbestätigt'],
  ])('unterscheidet bereits versuchte Hinweise mit Status %s', async (previousState, text) => {
    mocks.invoke.mockResolvedValue({ data: { state: 'already_attempted', previousState }, error: null });
    const { container } = render(<BankImport />);
    await screen.findByRole('option', { name: /^Testbank/ });
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: { files: [new File(['REJECT'], 'Outbank.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text));
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('versendet keine veraltete Dateiprüfung nach einem Kontowechsel', async () => {
    let resolve!: (value: unknown) => void;
    mocks.parse.mockImplementation(() => new Promise(r => { resolve = r; }));
    const { container } = render(<BankImport />);
    await screen.findByRole('option', { name: /^Testbank/ });
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: { files: [new File(['REJECT'], 'Testauszug.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'account-b' } });
    resolve({ format: 'csv', needsMapping: false, warnings: [], requiresReview: false,
      transactions: [{ amount: -10, booking_text: 'REJECT', raw_data: {} }] });
    await waitFor(() => expect(container.querySelector('input[type=file]')).not.toBeDisabled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(mocks.invoke).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('startet bei automatisch erkannter Spaltenzuordnung genau einen Hinweis', async () => {
    mocks.parse.mockResolvedValue({ format: 'csv', needsMapping: true, warnings: [], requiresReview: false,
      headers: ['Buchungsdatum', 'Betrag', 'Buchungstext'], rows: [
        { Buchungsdatum: '28.12.2026', Betrag: '-10,00', Buchungstext: 'REJECT' },
      ], transactions: [] });
    mocks.invoke.mockResolvedValue({ data: { state: 'accepted' }, error: null });
    const { container } = render(<BankImport />);
    await screen.findByRole('option', { name: /^Testbank/ });
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: { files: [new File(['Künstlich'], 'Testauszug.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Zustellung noch nicht bestätigt'));
    expect(mocks.invoke).toHaveBeenCalledTimes(1); expect(mocks.insert).not.toHaveBeenCalled();
  });
});