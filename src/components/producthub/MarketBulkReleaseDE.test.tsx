import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { MarketBulkReleaseDE } from './MarketBulkReleaseDE';
import type { BulkRow } from '@/lib/producthub/marketBulk';

const row = (over: Partial<BulkRow>): BulkRow => ({ product_id: 'p1', name: 'Gerät A', alix_product_id: 'ALX-1', product_group: 'Diodenlaser', master_status: 'published', commerce_online: true, compliance_present: true, compliance_approved: true, images: 3, price_present: true, price_public_eur: false, market_status: null, market_version: 0, market_valid_from: null, market_valid_until: null, price_confirmed: false, ...over });
const rows = [row({}), row({ product_id: 'p2', name: 'Gerät B' }), row({ product_id: 'p3', name: 'Gerät Gesperrt', market_status: 'blocked', market_version: 2 }), row({ product_id: 'p4', name: 'Gerät Entwurf', master_status: 'draft' })];
const makeApi = (over = {}) => ({ overview: vi.fn(async () => rows), release: vi.fn(async () => ({ requested: 2, granted: 2, unchanged: 0, skipped: 0, failed: 0, results: [{ product_id: 'p1', outcome: 'granted', reason: null, price_confirmed: false, version: 1 }, { product_id: 'p2', outcome: 'granted', reason: null, price_confirmed: false, version: 1 }] })), sync: vi.fn(async () => undefined), ...over }) as any;
const mount = (api: any, canManage = true) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><MarketBulkReleaseDE canManage={canManage} api={api} retryWait={async () => undefined} /></MemoryRouter></QueryClientProvider>);
const open = async (api: any) => { mount(api); fireEvent.click(screen.getByRole('button', { name: 'Sammelfreigabe Deutschland' })); await screen.findByText('Gerät A'); };
const toEvidence = () => { fireEvent.click(screen.getByRole('button', { name: 'Alle 2 gefilterten freigabefähigen Geräte auswählen' })); fireEvent.click(screen.getByRole('button', { name: 'Weiter mit 2 Geräten' })); };
const fill = () => { fireEvent.change(screen.getByLabelText('Gemeinsamer interner Nachweis'), { target: { value: 'Synthetischer Nachweis 1' } }); fireEvent.change(screen.getByLabelText('Gültig von (UTC)'), { target: { value: '2026-12-24T00:00' } }); fireEvent.click(screen.getByLabelText(/Ich bestätige, dass der dokumentierte Nachweis jedes der 2/)); };

describe('Sammelfreigabe Deutschland', () => {
  it('bleibt für Unberechtigte gesperrt und lädt nichts', () => {
    const api = makeApi(); mount(api, false);
    const button = screen.getByRole('button', { name: 'Sammelfreigabe Deutschland' });
    expect(button).toBeDisabled(); fireEvent.click(button);
    expect(api.overview).not.toHaveBeenCalled();
  });
  it('zeigt die serverseitige Abweisung ohne Deutschland-Zuordnung', async () => {
    const api = makeApi({ overview: vi.fn(async () => { throw Error('forbidden'); }) }); mount(api);
    fireEvent.click(screen.getByRole('button', { name: 'Sammelfreigabe Deutschland' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nur aktive Super Admins mit Deutschland-Zuordnung');
  });
  it('wählt nur freigabefähige Geräte mit ausdrücklicher Anzahl und nennt Blockierungsgründe', async () => {
    await open(makeApi());
    expect(screen.getByLabelText('Gerät Gesperrt auswählen')).toBeDisabled();
    expect(screen.getByLabelText('Gerät Entwurf auswählen')).toBeDisabled();
    expect(screen.getByText(/gesperrt\/widerrufen – nur im Einzelvorgang/)).toBeInTheDocument();
    expect(screen.getByText('Master nicht veröffentlicht')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Alle 2 gefilterten freigabefähigen Geräte auswählen' }));
    expect(screen.getByText(/^2 ausgewählt/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Suche'), { target: { value: 'Gerät B' } });
    expect(screen.getByRole('button', { name: 'Alle 1 gefilterten freigabefähigen Geräte auswählen' })).toBeInTheDocument();
  });
  it('speichert Geräte ohne Compliance und synchronisiert ohne Prüfblockierung', async () => {
    const api = makeApi({ overview: vi.fn(async () => rows.map(r => ({ ...r, compliance_present: false, compliance_approved: false }))) });
    await open(api);
    expect(screen.getByLabelText('Gerät A auswählen')).toBeEnabled();
    expect(screen.queryByRole('columnheader', { name: 'Prüfstatus' })).not.toBeInTheDocument();
    toEvidence(); fill();
    fireEvent.click(screen.getByRole('button', { name: '2 Geräte für Deutschland freigeben' }));
    await screen.findByText(/Signierter Marktabgleich bestätigt/);
    expect(api.release).toHaveBeenCalledTimes(1);
    expect(api.sync).toHaveBeenCalledTimes(1);
  });
  it('sendet nichts ohne Nachweis, Gültigkeit und Bestätigung', async () => {
    const api = makeApi(); await open(api); toEvidence();
    const submit = screen.getByRole('button', { name: '2 Geräte für Deutschland freigeben' });
    expect(submit).toBeDisabled();
    expect(within(screen.getByRole('list', { name: 'Offene Angaben' })).getByText(/Gemeinsamer Nachweis/)).toBeInTheDocument();
    fireEvent.click(submit); expect(api.release).not.toHaveBeenCalled();
  });
  it('gibt die Auswahl mit gesehener Version frei und gleicht genau einmal ab', async () => {
    const api = makeApi(); await open(api); toEvidence(); fill();
    fireEvent.click(screen.getByRole('button', { name: '2 Geräte für Deutschland freigeben' }));
    expect(await screen.findByText(/2 freigegeben · 0 unverändert · 0 übersprungen · 0 fehlgeschlagen/)).toBeInTheDocument();
    expect(api.release).toHaveBeenCalledTimes(1);
    expect(api.release.mock.calls[0][0]).toMatchObject({ p_items: [{ product_id: 'p1', expected_version: 0 }, { product_id: 'p2', expected_version: 0 }], p_evidence: 'Synthetischer Nachweis 1', p_valid_from: '2026-12-24T00:00:00.000Z', p_confirmed: true, p_price_confirmed: false, p_price_valid_from: null });
    await screen.findByText(/Signierter Marktabgleich bestätigt/);
    expect(api.sync).toHaveBeenCalledTimes(1);
  });
  it('zeigt Teilerfolg je Gerät und bietet bei unbestätigtem Abgleich nur eine Wiederholung an', async () => {
    const api = makeApi({ release: vi.fn(async () => ({ requested: 2, granted: 1, unchanged: 0, skipped: 0, failed: 1, results: [{ product_id: 'p1', outcome: 'granted', reason: null, price_confirmed: false, version: 1 }, { product_id: 'p2', outcome: 'failed', reason: 'version_conflict', price_confirmed: false, version: null }] })), sync: vi.fn(async () => { throw Error('Marktabgleich ausstehend'); }) });
    await open(api); toEvidence(); fill();
    fireEvent.click(screen.getByRole('button', { name: '2 Geräte für Deutschland freigeben' }));
    expect(await screen.findByText(/Teilerfolg/)).toBeInTheDocument();
    expect(screen.getByText('Zwischenzeitlich geändert – Übersicht neu laden')).toBeInTheDocument();
    const retry = await screen.findByRole('button', { name: 'Marktabgleich erneut versuchen' });
    expect(api.sync).toHaveBeenCalledTimes(3);
    expect(screen.getByText(/nach 3 Versuchen nicht bestätigt/)).toBeInTheDocument();
    api.sync.mockResolvedValueOnce(undefined); fireEvent.click(retry);
    await screen.findByText(/Signierter Marktabgleich bestätigt/);
    expect(api.sync).toHaveBeenCalledTimes(4);
    expect(api.release).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Fehlgeschlagene erneut auswählen' }));
    await waitFor(() => expect(screen.getByText(/^1 ausgewählt/)).toBeInTheDocument());
  });
  it('überspringt den Abgleich, wenn nichts geändert wurde', async () => {
    const api = makeApi({ release: vi.fn(async () => ({ requested: 2, granted: 0, unchanged: 0, skipped: 2, failed: 0, results: [{ product_id: 'p1', outcome: 'skipped', reason: 'blocked_existing', price_confirmed: false, version: 3 }, { product_id: 'p2', outcome: 'skipped', reason: 'commerce_not_online', price_confirmed: false, version: null }] })) });
    await open(api); toEvidence(); fill();
    fireEvent.click(screen.getByRole('button', { name: '2 Geräte für Deutschland freigeben' }));
    expect(await screen.findByText(/Kein Marktabgleich nötig/)).toBeInTheDocument();
    expect(api.sync).not.toHaveBeenCalled();
  });
});
