import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { MarketBulkReleaseDE } from './MarketBulkReleaseDE';
import { normalizeRow, type BulkRow } from '@/lib/producthub/marketBulk';

const row = (over: Partial<BulkRow>): BulkRow => normalizeRow({ product_id: 'p1', name: 'Gerät A', alix_product_id: 'ALX-1', product_group: 'Diodenlaser', master_status: 'published', commerce_online: true, compliance_present: true, compliance_approved: true, images: 3, price_present: true, price_public_eur: false, market_status: null, market_version: 0, market_valid_from: null, market_valid_until: null, price_confirmed: false, ...over });
const rows = [row({}), row({ product_id: 'p2', name: 'Gerät B' }), row({ product_id: 'p3', name: 'Gerät Gesperrt', market_status: 'blocked', market_version: 2 }), row({ product_id: 'p4', name: 'Gerät Entwurf', master_status: 'draft' })];
const makeApi = (over = {}) => ({ overview: vi.fn(async () => rows), release: vi.fn(async () => ({ requested: 2, granted: 2, unchanged: 0, skipped: 0, failed: 0, results: [{ product_id: 'p1', outcome: 'granted', reason: null, price_confirmed: false, version: 1 }, { product_id: 'p2', outcome: 'granted', reason: null, price_confirmed: false, version: 1 }] })), sync: vi.fn(async () => undefined),
  confirmPrices: vi.fn(async () => ({ requested: 1, confirmed: 1, unchanged: 0, skipped: 0, failed: 0, results: [{ product_id: 'g1', outcome: 'confirmed', reason: null, version: 2 }] })),
  status: vi.fn(async () => ({ status: 'valid', seq: 9, previous_seq: 8, issued_at: '2026-12-24T12:07:00.000Z', age_seconds: 60, pinned: false, hash_ok: true, signature_ok: true, contract_ok: true, manifest_ok: true, provisional_signature: true, products: 375, releases_de: 1, with_price: 0, de: [{ id: 'g1', price: false, valid_until: null }], health: { checked_at: '2026-12-24T12:07:00.000Z', healthy: true, fresh: true } })),
  ...over }) as any;
const eur = (over = {}) => ({ present: true, currency: 'EUR', amount: 2999, basis: 'net' as const, vat_rate: 19, country_public: true, global_public: true, eligible: true, reason: null, ...over });
const granted = (over: Partial<BulkRow>) => row({ market_status: 'granted', market_version: 1, market_valid_from: '2026-12-24T12:05:00+00:00', market_valid_until: '2027-12-31T09:00:00+00:00', export_expected: true, ...over });
const priceRows = [
  granted({ product_id: 'g1', name: 'Scanner Öffentlich', price: eur(), price_hash: 'hash-g1', images: 2, image_url: 'https://example.invalid/g1.png', hero_present: true }),
  granted({ product_id: 'g2', name: 'Laser Vertraulich', price: eur({ eligible: false, country_public: false, reason: 'price_not_public_de' }), price_hash: 'hash-g2', images: 0 }),
  granted({ product_id: 'g3', name: 'Gerät Bestätigt', price: eur(), price_hash: 'hash-g3', price_confirmed: true, price_confirmed_at: '2026-12-24T12:30:00+00:00', price_valid_from: '2026-12-24T12:05:00+00:00' }),
  row({ product_id: 'g4', name: 'Gerät Widerrufen', market_status: 'blocked', market_version: 3, price: eur(), export_reason: 'blocked_existing' }),
  row({ product_id: 'g5', name: 'Gerät Ohne Freigabe', price: eur(), export_reason: 'no_release' }),
];
const openPrice = async (api: any) => { mount(api); fireEvent.click(screen.getByRole('button', { name: 'Sammelfreigabe Deutschland' })); await screen.findByText('Scanner Öffentlich'); fireEvent.click(screen.getByRole('button', { name: 'Deutsche Preise bestätigen' })); };
const toPriceEvidence = () => { fireEvent.click(screen.getByRole('button', { name: 'Alle 1 gefilterten bestätigungsfähigen Preise auswählen' })); fireEvent.click(screen.getByRole('button', { name: 'Weiter mit 1 Preisen' })); };
const fillPrice = () => { fireEvent.change(screen.getByLabelText('Gemeinsamer interner Preisnachweis'), { target: { value: 'Preisliste DE 12/2026' } }); fireEvent.click(screen.getByRole('button', { name: 'Zeitraum der Marktfreigaben übernehmen' })); };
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
  it('zeigt Compliance als tatsächlichen Informationsstand und speichert Geräte ohne Compliance weiterhin', async () => {
    const api = makeApi({ overview: vi.fn(async () => rows.map(r => ({ ...r, compliance_present: false, compliance_approved: false }))) });
    await open(api);
    expect(screen.getByLabelText('Gerät A auswählen')).toBeEnabled();
    expect(screen.getByRole('columnheader', { name: 'Compliance (Information)' })).toBeInTheDocument();
    expect(screen.getAllByText('Kein Datensatz').length).toBeGreaterThan(0);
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
  it('zeigt Preis mit Währung, öffentliche Anzeige, Bilder, Compliance und den geprüften Exportstand je Gerät', async () => {
    await openPrice(makeApi({ overview: vi.fn(async () => priceRows) }));
    const scanner = screen.getByText('Scanner Öffentlich').closest('tr')!, secret = screen.getByText('Laser Vertraulich').closest('tr')!;
    expect(within(scanner).getByText(/2\.999,00\s€ netto · 19 % USt/)).toBeInTheDocument();
    expect(within(scanner).getByText('Öffentliche Preisanzeige: ja')).toBeInTheDocument();
    expect(within(scanner).getByRole('img', { name: 'Vorschau Scanner Öffentlich' })).toHaveAttribute('src', 'https://example.invalid/g1.png');
    expect(within(scanner).getByText(/Im signierten Abgleich Nr\. 9 · Preis auf Anfrage/)).toBeInTheDocument();
    expect(within(secret).getByText('Kein Bild')).toBeInTheDocument();
    expect(within(secret).queryByRole('img')).not.toBeInTheDocument();
    expect(within(secret).getByText(/Hauptbild fehlt/)).toBeInTheDocument();
    expect(within(secret).getByText(/Öffentliche Preisanzeige: nein – Deutscher Preis ist nicht als öffentlich gekennzeichnet/)).toBeInTheDocument();
    expect(within(secret).getByText('Exportfähig – noch nicht im signierten Abgleich')).toBeInTheDocument();
    expect(within(screen.getByText('Gerät Ohne Freigabe').closest('tr')!).getByText('Nicht exportiert: Keine Marktfreigabe für Deutschland')).toBeInTheDocument();
    expect(await screen.findByText(/Letzter gültiger Abgleich: Nr\. 9 .* 1 Marktfreigaben Deutschland, davon 0 mit Preis/)).toBeInTheDocument();
  });
  it('lässt zur Preisbestätigung nur erteilte Freigaben mit öffentlichem, noch unbestätigtem Preis zu', async () => {
    await openPrice(makeApi({ overview: vi.fn(async () => priceRows) }));
    expect(screen.getByLabelText('Scanner Öffentlich auswählen')).toBeEnabled();
    for (const name of ['Laser Vertraulich', 'Gerät Bestätigt', 'Gerät Widerrufen', 'Gerät Ohne Freigabe']) expect(screen.getByLabelText(`${name} auswählen`)).toBeDisabled();
    expect(within(screen.getByText('Gerät Widerrufen').closest('tr')!).getByText('Marktfreigabe gesperrt/widerrufen – nur im Einzelvorgang änderbar')).toBeInTheDocument();
    expect(within(screen.getByText('Gerät Bestätigt').closest('tr')!).getByText('Preis bereits bestätigt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alle 1 gefilterten bestätigungsfähigen Preise auswählen' })).toBeEnabled();
  });
  it('sendet keine Preisbestätigung ohne Nachweis, Gültigkeit und beide ausdrücklichen Bestätigungen', async () => {
    const api = makeApi({ overview: vi.fn(async () => priceRows) }); await openPrice(api); toPriceEvidence();
    const submit = screen.getByRole('button', { name: '1 Preise bestätigen' });
    expect(submit).toBeDisabled();
    fillPrice(); fireEvent.click(screen.getByLabelText(/Preisnachweis jeden der 1 ausgewählten Preise abdeckt/));
    expect(submit).toBeDisabled();
    expect(within(screen.getByRole('list', { name: 'Offene Angaben' })).getByText(/Ausdrückliche Freigabe der Übertragung/)).toBeInTheDocument();
    fireEvent.click(submit); expect(api.confirmPrices).not.toHaveBeenCalled(); expect(api.release).not.toHaveBeenCalled();
  });
  it('bestätigt Preise mit gesehener Version und Preisstand, ohne die Marktfreigabe neu zu erteilen, und gleicht einmal ab', async () => {
    const api = makeApi({ overview: vi.fn(async () => priceRows) }); await openPrice(api); toPriceEvidence(); fillPrice();
    fireEvent.click(screen.getByLabelText(/Preisnachweis jeden der 1 ausgewählten Preise abdeckt/));
    fireEvent.click(screen.getByLabelText(/Übertragung dieser 1 bereits öffentlichen Preise/));
    fireEvent.click(screen.getByRole('button', { name: '1 Preise bestätigen' }));
    expect(await screen.findByText(/1 bestätigt · 0 unverändert · 0 übersprungen · 0 fehlgeschlagen/)).toBeInTheDocument();
    expect(api.confirmPrices).toHaveBeenCalledTimes(1);
    expect(api.confirmPrices.mock.calls[0][0]).toEqual({ p_items: [{ product_id: 'g1', expected_version: 1, expected_price_hash: 'hash-g1' }], p_price_evidence: 'Preisliste DE 12/2026', p_price_valid_from: '2026-12-24T12:05:00.000Z', p_price_valid_until: '2027-12-31T09:00:00.000Z', p_confirmed: true, p_transfer_confirmed: true });
    await screen.findByText(/Signierter Marktabgleich bestätigt/);
    expect(api.sync).toHaveBeenCalledTimes(1);
    expect(api.release).not.toHaveBeenCalled();
  });
  it('zeigt Teilfehler der Preisbestätigung verständlich und gleicht ohne Änderung nicht ab', async () => {
    const api = makeApi({ overview: vi.fn(async () => priceRows), confirmPrices: vi.fn(async () => ({ requested: 1, confirmed: 0, unchanged: 0, skipped: 0, failed: 1, results: [{ product_id: 'g1', outcome: 'failed', reason: 'price_changed', version: 1 }] })) });
    await openPrice(api); toPriceEvidence(); fillPrice();
    fireEvent.click(screen.getByLabelText(/Preisnachweis jeden der 1 ausgewählten Preise abdeckt/));
    fireEvent.click(screen.getByLabelText(/Übertragung dieser 1 bereits öffentlichen Preise/));
    fireEvent.click(screen.getByRole('button', { name: '1 Preise bestätigen' }));
    expect(await screen.findByText('Preis wurde zwischenzeitlich geändert – Übersicht neu laden')).toBeInTheDocument();
    expect(screen.getByText(/Kein Marktabgleich nötig/)).toBeInTheDocument();
    expect(api.sync).not.toHaveBeenCalled();
  });
  it('bietet den gezielten Abgleich als bewusste Handlung an und übernimmt keinen ungültigen Abgleichstand', async () => {
    const api = makeApi({ overview: vi.fn(async () => priceRows), status: vi.fn(async () => ({ status: 'invalid', seq: 9, previous_seq: 8, issued_at: '2026-12-24T12:07:00.000Z', age_seconds: 60, pinned: false, hash_ok: true, signature_ok: false, contract_ok: true, manifest_ok: true, provisional_signature: true, products: 375, releases_de: 0, with_price: 0, de: [], health: { checked_at: null, healthy: false, fresh: false } })) });
    await openPrice(api);
    expect(await screen.findByText(/Letzter Abgleich Nr\. 9 ist nicht gültig \(Signatur\)/)).toBeInTheDocument();
    expect(within(screen.getByText('Scanner Öffentlich').closest('tr')!).getByText('Exportfähig – Abgleichstand nicht geprüft')).toBeInTheDocument();
    expect(api.sync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt gezielt abgleichen' }));
    await screen.findByText(/Signierter Marktabgleich bestätigt/);
    expect(api.sync).toHaveBeenCalledTimes(1);
    expect(api.confirmPrices).not.toHaveBeenCalled();
  });
});
