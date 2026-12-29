import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

type Deferred = { resolve: (v: any) => void; reject: (e: any) => void; args: any };
const api = vi.hoisted(() => ({ pending: [] as Deferred[] }));
const proof = vi.hoisted(() => ({ stored: [] as any[], fail: false }));
vi.mock('@/lib/bank/api', () => ({
  listBankAccounts: async () => [],
  deleteTransactions: vi.fn(),
  listTransactions: (args: any) => new Promise((resolve, reject) => { api.pending.push({ resolve, reject, args }); }),
}));
// Die Statusprüfung läuft echt (provenList); nur Datenbank und Trefferberechnung sind ersetzt.
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const data = table === 'bank_transactions' ? proof.stored : table === 'tenants' ? [{ id: 't', code: 'DE' }] : [{ id: 'a1', tenant_id: 't', company_id: 'c', active: true }];
      const b: any = { then: (ok: any, no: any) => Promise.resolve(proof.fail ? { data: null, error: new Error('Lesefehler') } : { data, error: null }).then(ok, no) };
      for (const m of ['select', 'eq', 'in', 'order', 'range']) b[m] = () => b;
      return b;
    },
  },
}));
vi.mock('@/lib/bank/matching', () => ({ freshSuggestions: async (tx: any) => (tx.id === 'neu' ? [{ matching_score: 97 }] : [{ matching_score: 8 }, { matching_score: 8 }]), clearSuggestionCache: vi.fn() }));
vi.mock('@/hooks/useCanDelete', () => ({ useCanDelete: () => false }));
vi.mock('@/contexts/AccountingRegionContext', () => ({ useAccountingRegion: () => ({ region: 'EU' }) }));
vi.mock('@/components/bank/TxDetailPanel', () => ({ default: ({ tx }: any) => (tx ? <div data-testid="detail">{tx.id}</div> : null) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import TxListPage from './TxListPage';
import { toast } from 'sonner';
import { clearProven } from '@/lib/bank/provenList';

const row = (id: string, o: any = {}) => ({ id, tenant_id: 't', company_id: 'c', bank_account_id: 'a1', is_duplicate: false, is_return_debit: false, booking_date: '2026-12-04', amount: 45, currency: 'EUR', transaction_type: 'eingang', status: 'sicher', matching_score: 100, sender_receiver_name: `Kunde ${id}`, ...o });
const stale = [row('alt1'), row('alt2', { amount: -351.34, transaction_type: 'ausgang', matching_score: 96 })];
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const statusSelect = () => screen.getAllByRole('combobox').find(el => Array.from((el as HTMLSelectElement).options).some(o => o.value === 'einzelpruefung')) as HTMLSelectElement;
const exportButtons = () => ['CSV', 'Excel', 'PDF'].map(n => screen.getByRole('button', { name: n }));
/** Beantwortet alle offenen Seitenabfragen des genannten Statusfilters. */
async function answer(match: (args: any) => boolean, rows: any[]) {
  for (const p of api.pending.splice(0)) { if (match(p.args)) p.resolve({ rows, count: rows.length }); else api.pending.push(p); }
  await flush();
}

beforeEach(() => { clearProven(); api.pending = []; proof.stored = stale; proof.fail = false; vi.mocked(toast.error).mockClear(); });

describe('Buchungsliste – kein veralteter Stand unter neuem Filter', () => {
  it('verdeckt Altzeilen, Zähler und Summen und sperrt den Export, bis die neue Abfrage fertig ist', async () => {
    render(<TxListPage title="Buchungen" />);
    await flush();
    await answer(() => true, stale);
    expect(await screen.findByText('Kunde alt1')).toBeInTheDocument();
    expect(screen.getByTestId('list-summary')).toHaveTextContent('2 Buchungen');
    // Prüfung liegt vor, belegt aber nichts: beide Altfälle sind Einzelprüfung ohne 100 % / 96 %
    await waitFor(() => expect(screen.getAllByLabelText(/^Einzelprüfung/)).toHaveLength(2));
    expect(document.querySelector('[title*="%"],[aria-label*="%"]')).toBeNull();
    fireEvent.click(screen.getByText('Kunde alt1'));
    expect(screen.getByTestId('detail')).toBeInTheDocument();

    const fresh = row('neu', { matching_score: 90 });
    clearProven(); proof.stored = [fresh, ...stale];
    fireEvent.change(statusSelect(), { target: { value: 'sicher' } });
    await flush();
    expect(screen.queryByText('Kunde alt1')).toBeNull();
    expect(screen.getByTestId('list-summary')).toHaveTextContent('Buchungen werden geladen');
    expect(screen.getByTestId('list-summary')).not.toHaveTextContent('2 Buchungen');
    expect(screen.queryByTestId('detail')).toBeNull();
    for (const b of exportButtons()) expect(b).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Weiter' })).toBeDisabled();

    await answer(a => (a.status ?? []).includes('sicher'), [fresh, ...stale]);
    await waitFor(() => expect(screen.getByTestId('list-summary')).toHaveTextContent('1 Buchungen'));
    expect(screen.getByText('Kunde neu')).toBeInTheDocument();
    expect(screen.queryByText('Kunde alt1')).toBeNull();
    for (const b of exportButtons()) expect(b).toBeEnabled();
  });

  it('verwirft die Antwort und den Fehler einer überholten Abfrage', async () => {
    render(<TxListPage title="Buchungen" />);
    await flush();
    const first = api.pending.splice(0);
    fireEvent.change(statusSelect(), { target: { value: 'verbucht' } });
    await flush();
    // Die alte Abfrage scheitert erst jetzt: kein Fehlerbild, die neue Abfrage lädt weiter
    for (const p of first) p.reject(new Error('canceling statement due to statement timeout'));
    await flush();
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.getByTestId('list-summary')).toHaveTextContent('Buchungen werden geladen');
    await answer(a => (a.status ?? []).includes('verbucht'), [row('gebucht', { status: 'verbucht', matching_score: 26 })]);
    expect(await screen.findByText('Kunde gebucht')).toBeInTheDocument();
    expect(screen.getByLabelText('Verbucht')).toBeInTheDocument();
    expect(document.querySelector('[title*="26"],[aria-label*="26"]')).toBeNull();
  });

  it('zeigt bei fehlgeschlagener Prüfung einen Fehler statt „0 sicher“ und lässt keinen Export zu', async () => {
    proof.fail = true;
    render(<TxListPage title="Buchungen" />);
    await flush();
    await answer(() => true, stale);
    // Ohne Prüfung gilt jeder gespeicherte Treffer als Einzelprüfung
    expect(screen.getAllByText('Einzelprüfung').length).toBeGreaterThanOrEqual(2);
    fireEvent.change(statusSelect(), { target: { value: 'sicher' } });
    await flush();
    await answer(() => true, stale);
    await waitFor(() => expect(screen.getByTestId('list-summary')).toHaveTextContent('konnten nicht geladen werden'));
    expect(screen.getByTestId('list-summary')).not.toHaveTextContent('0 Buchungen');
    expect(screen.queryByText('Keine Buchungen gefunden.')).toBeNull();
    for (const b of exportButtons()) expect(b).toBeDisabled();
  });

  it('bietet den Exportumfang ausdrücklich an – Standard „Alle gefilterten Buchungen“', async () => {
    render(<TxListPage title="Buchungen" />);
    await flush();
    await answer(() => true, stale);
    const scope = screen.getByLabelText('Exportumfang') as HTMLSelectElement;
    expect(scope.value).toBe('alle');
    expect(scope).toHaveTextContent('Alle gefilterten Buchungen (2)');
    expect(scope).toHaveTextContent('Aktuelle Seite (2)');
  });
});
