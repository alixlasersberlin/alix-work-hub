import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { MarketBeautyUvpDE } from './MarketBeautyUvpDE';
import { normalizeUvpRow, type UvpRow } from '@/lib/producthub/marketUvp';

const uvp = (over = {}) => ({ present: true, amount: 18900, currency: 'EUR', basis: 'net' as const, vat_rate: 19, tiered: false, eligible: true, reason: null, hash: 'hash-1', ...over });
const granted = (over: Partial<UvpRow>) => normalizeUvpRow({ product_id: 'u1', name: 'Alix Body Glow', sku: 'alix-bodyglow', market_status: 'granted', market_valid_from: '2026-12-24T12:05:00+00:00', market_valid_until: '2027-12-31T09:00:00+00:00', release_active: true, gate_open: true, beauty_channel: 'on', uvp: uvp(), uvp_hash: 'hash-1', ...over });
const rows = [
  granted({}),
  granted({ product_id: 'u2', name: 'BodyGlow', sku: null, slug: 'bodyglow-archiv-20260908', uvp: uvp({ amount: 21900, hash: 'hash-2' }), uvp_hash: 'hash-2' }),
  granted({ product_id: 'u3', name: 'Alix Twin', sku: 'alix-secret-twin', uvp: uvp({ present: false, amount: null, eligible: false, reason: 'uvp_missing' }) }),
  granted({ product_id: 'u4', name: 'AI Face Scanner', uvp: uvp({ amount: 4950, eligible: false, reason: 'uvp_special_price_active' }) }),
  normalizeUvpRow({ product_id: 'u5', name: 'Gerät Ohne Freigabe', uvp: uvp() }),
  normalizeUvpRow({ product_id: 'u6', name: 'Gerät Widerrufen', market_status: 'blocked', uvp: uvp() }),
];
const makeApi = (over = {}) => ({
  overview: vi.fn(async () => rows),
  confirmUvp: vi.fn(async () => ({ requested: 2, confirmed: 1, unchanged: 0, skipped: 0, failed: 1, results: [{ product_id: 'u1', outcome: 'confirmed', reason: null, version: 1 }, { product_id: 'u2', outcome: 'failed', reason: 'uvp_changed', version: 0 }] })),
  setUvp: vi.fn(async () => ({ product_id: 'u2', status: 'excluded', version: 1 })),
  exportState: vi.fn(async () => ({ enabled: false, version: 0, updated_at: null, note: null })),
  setExport: vi.fn(async () => ({ enabled: true, version: 1 })),
  sync: vi.fn(async () => undefined),
  status: vi.fn(async () => ({ status: 'valid', seq: 9, previous_seq: 8, issued_at: '2026-12-24T12:07:00.000Z', age_seconds: 60, pinned: false, hash_ok: true, signature_ok: true, contract_ok: true, manifest_ok: true, provisional_signature: true, products: 375, releases_de: 4, with_price: 0, with_uvp: 0, de: [{ id: 'u1', price: false, uvp: false, valid_until: null }], health: { checked_at: '2026-12-24T12:07:00.000Z', healthy: true, fresh: true } })),
  ...over }) as any;
const mount = (api: any, canManage = true) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><MarketBeautyUvpDE canManage={canManage} api={api} retryWait={async () => undefined} /></MemoryRouter></QueryClientProvider>);
const open = async (api: any) => { mount(api); fireEvent.click(screen.getByRole('button', { name: 'UVP Beauty Shop Deutschland' })); await screen.findByText('Alix Body Glow'); await screen.findByText(/Übertragung der UVP an Commerce\/Beauty/); };
const toEvidence = () => { fireEvent.click(screen.getByRole('button', { name: 'Alle 2 gefilterten bestätigungsfähigen UVPs auswählen' })); fireEvent.click(screen.getByRole('button', { name: 'Weiter mit 2 UVPs' })); };
const fill = () => { fireEvent.change(screen.getByLabelText('Gemeinsamer interner Nachweis'), { target: { value: 'Preisliste DE 12/2026' } }); fireEvent.click(screen.getByRole('button', { name: 'Zeitraum der Marktfreigaben übernehmen' })); };

describe('UVP Beauty Shop Deutschland', () => {
  it('bleibt für Unberechtigte gesperrt und lädt nichts', () => {
    const api = makeApi(); mount(api, false);
    const button = screen.getByRole('button', { name: 'UVP Beauty Shop Deutschland' });
    expect(button).toBeDisabled(); fireEvent.click(button);
    expect(api.overview).not.toHaveBeenCalled();
  });
  it('zeigt die serverseitige Abweisung', async () => {
    mount(makeApi({ overview: vi.fn(async () => { throw Error('forbidden'); }) }));
    fireEvent.click(screen.getByRole('button', { name: 'UVP Beauty Shop Deutschland' }));
    expect(await screen.findByText(/Nur aktive Super Admins mit Deutschland-Zuordnung dürfen die UVP-Anzeige verwalten/)).toBeInTheDocument();
  });
  it('wählt nur übertragbare UVPs erteilter Freigaben; Twin bleibt auf Anfrage, Sonderpreis und Widerruf bleiben gesperrt', async () => {
    await open(makeApi());
    expect(screen.getByLabelText('Alix Body Glow auswählen')).toBeEnabled();
    expect(screen.getByLabelText('Alix Twin auswählen')).toBeDisabled();
    expect(screen.getByLabelText('AI Face Scanner auswählen')).toBeDisabled();
    expect(screen.getAllByText(/Keine deutsche UVP hinterlegt – Shop zeigt „Preis auf Anfrage“/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Sonderpreis hinterlegt/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Gerät Ohne Freigabe')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Anzeigen'), { target: { value: 'all' } });
    expect(screen.getByLabelText('Gerät Ohne Freigabe auswählen')).toBeDisabled();
    expect(screen.getByLabelText('Gerät Widerrufen auswählen')).toBeDisabled();
    expect(screen.getByText(/Übertragung der UVP an Commerce\/Beauty: ausgeschaltet/)).toBeInTheDocument();
  });
  it('bestätigt nur mit Nachweis, Gültigkeit und beiden Bestätigungen; ohne eingeschaltete Übertragung kein Abgleich', async () => {
    const api = makeApi(); await open(api); toEvidence();
    const submit = screen.getByRole('button', { name: '2 UVPs bestätigen' });
    expect(submit).toBeDisabled(); fill();
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Ich bestätige, dass der dokumentierte Nachweis jede der 2/));
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/unverbindliche Preisempfehlung im Beauty Shop Deutschland frei/));
    expect(submit).toBeEnabled(); fireEvent.click(submit);
    expect(await screen.findByText('1 bestätigt · 0 unverändert · 0 übersprungen · 1 fehlgeschlagen (von 2)')).toBeInTheDocument();
    expect(api.confirmUvp).toHaveBeenCalledWith(expect.objectContaining({ p_confirmed: true, p_display_confirmed: true, p_evidence: 'Preisliste DE 12/2026', p_items: [{ product_id: 'u1', expected_version: 0, expected_uvp_hash: 'hash-1' }, { product_id: 'u2', expected_version: 0, expected_uvp_hash: 'hash-2' }] }));
    expect(screen.getByText(/Teilerfolg/)).toBeInTheDocument();
    expect(screen.getByText(/UVP wurde zwischenzeitlich geändert/)).toBeInTheDocument();
    expect(screen.getByText(/Übertragung an die Shops ist ausgeschaltet; der signierte Abgleich bleibt unverändert/)).toBeInTheDocument();
    expect(api.sync).not.toHaveBeenCalled();
  });
  it('gleicht bei eingeschalteter Übertragung genau einmal je Vorgang ab', async () => {
    const api = makeApi({ exportState: vi.fn(async () => ({ enabled: true, version: 1, updated_at: '2026-12-24T12:00:00+00:00', note: 'x' })) });
    await open(api); toEvidence(); fill();
    fireEvent.click(screen.getByLabelText(/Ich bestätige, dass der dokumentierte Nachweis jede der 2/));
    fireEvent.click(screen.getByLabelText(/unverbindliche Preisempfehlung im Beauty Shop Deutschland frei/));
    fireEvent.click(screen.getByRole('button', { name: '2 UVPs bestätigen' }));
    await screen.findByText(/Signierter Marktabgleich bestätigt/);
    expect(api.sync).toHaveBeenCalledTimes(1);
  });
  it('schließt den SKU-losen Datensatz nur für den Beauty Shop aus – mit Begründung und Bestätigung, ohne etwas zu löschen', async () => {
    const api = makeApi(); await open(api);
    fireEvent.click(screen.getByRole('button', { name: 'BodyGlow für Beauty Shop ausschließen' }));
    const section = screen.getByRole('region', { name: 'Für den Beauty Shop ausschließen' });
    expect(within(section).getByText(/SKU: keine/)).toBeInTheDocument();
    expect(within(section).getByText(/Es wird nichts gelöscht oder zusammengeführt/)).toBeInTheDocument();
    const save = within(section).getByRole('button', { name: 'Ausschluss speichern' });
    expect(save).toBeDisabled();
    fireEvent.change(within(section).getByLabelText('Begründung'), { target: { value: 'Dublette ohne SKU, maßgeblich ist alix-bodyglow' } });
    expect(save).toBeDisabled();
    fireEvent.click(within(section).getByLabelText(/ausdrücklich nur für den Beauty Shop Deutschland aus/));
    fireEvent.click(save);
    await waitFor(() => expect(api.setUvp).toHaveBeenCalledWith({ p_product_id: 'u2', p_action: 'exclude', p_reason: 'Dublette ohne SKU, maßgeblich ist alix-bodyglow', p_expected_version: 0, p_confirmed: true }));
    expect(api.sync).not.toHaveBeenCalled();
  });
  it('schaltet die Übertragung nur mit Begründung und ausdrücklicher Bestätigung ein', async () => {
    const api = makeApi(); await open(api);
    fireEvent.click(screen.getByRole('button', { name: 'Übertragung einschalten' }));
    const go = screen.getByRole('button', { name: 'Jetzt einschalten' });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Begründung'), { target: { value: 'Commerce und Beauty abgenommen' } });
    fireEvent.click(screen.getByLabelText(/Ich bestätige, dass Commerce und Beauty das zusätzliche UVP-Feld verarbeiten/));
    fireEvent.click(go);
    await waitFor(() => expect(api.setExport).toHaveBeenCalledWith({ p_enabled: true, p_reason: 'Commerce und Beauty abgenommen', p_expected_version: 0, p_confirmed: true }));
    await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
  });
});
