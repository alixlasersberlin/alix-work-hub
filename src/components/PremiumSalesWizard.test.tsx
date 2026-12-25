import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PremiumSalesWizard from './PremiumSalesWizard';
import { P_DICT, type PLang } from '@/i18n/premium-wizard';
import { PREMIUM_CATEGORIES } from '@/lib/beratung-premium/categories';

const fixture = vi.hoisted(() => ({
  layout: { order: [2, 3, 1, 4], steps: {}, options: {}, fields: {} } as any,
  lang: 'de' as PLang,
  invoke: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: fixture.invoke } } }));
vi.mock('@/components/PremiumTurnstile', () => ({ default: ({ onToken, resetSignal }: any) => <><button onClick={() => onToken('synthetic-captcha')}>Test captcha</button><button onClick={() => onToken(null)}>Test unavailable</button><span data-testid="captcha-reset">{resetSignal}</span></> }));
vi.mock('@/lib/beratung/formSettings', () => ({ loadBeratungFormOverride: async () => ({}) }));
vi.mock('@/lib/beratung/formLayout', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/beratung/formLayout')>();
  return { ...original, loadBeratungLayoutFor: async () => original.normalizeLayout('premium', fixture.layout) };
});
vi.mock('@/i18n/premium-wizard', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/i18n/premium-wizard')>();
  return { ...original, usePremiumLang: () => ({ lang: fixture.lang, setLang: vi.fn(), t: original.P_DICT[fixture.lang] }) };
});
beforeEach(() => {
  fixture.layout = { order: [2, 3, 1, 4], steps: {}, options: {}, fields: {} };
  fixture.lang = 'de';
  fixture.invoke.mockReset().mockResolvedValue({ data: { ok: true, lead_id: 'synthetic' }, error: null });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const t = () => P_DICT[fixture.lang];
const next = () => screen.getByRole('button', { name: t().next });
const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function fill(label: string, value: string) {
  const input = screen.getByText(label).parentElement!.querySelector('input')!;
  fireEvent.change(input, { target: { value } }); return input;
}
async function start() {
  render(<PremiumSalesWizard />); await act(async () => {});
  choose(t().intro_cta);
}
async function needs(category = 'Haarentfernung') {
  await start();
  choose(new RegExp(t().categories[category]));
  fireEvent.click(next());
  await screen.findByText(t().g_delivery);
}
async function profile() {
  await needs(); choose(t().delivery['schnellstmöglich']); choose(t().consultation['Telefonische Beratung']);
  fireEvent.click(next()); await screen.findByText(t().last_name);
}
function requiredProfile(emailLabel = t().email) {
  fill(t().last_name, 'Raster'); fill(emailLabel, 'profile@example.invalid'); fill(t().phone, '1711234567');
}
async function finish() {
  await profile(); requiredProfile(); fireEvent.click(next());
  expect(screen.getByRole('heading', { name: t().notes_title })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Synthetische Nachricht' } });
  fireEvent.click(next());
}

describe('Premium-Gesamtablauf', () => {
  it('verlangt Lieferung UND Beratungsart, Interessen bleiben optional', async () => {
    await needs(); expect(next()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(next()); expect(screen.getByText(t().g_delivery_err)).toBeInTheDocument(); expect(screen.getByText(t().g_consultation_err)).toBeInTheDocument();
    choose('schnellstmöglich'); expect(next()).toHaveAttribute('aria-disabled', 'true');
    choose('Telefonische Beratung'); expect(next()).toHaveAttribute('aria-disabled', 'false');
    choose('schnellstmöglich'); expect(next()).toHaveAttribute('aria-disabled', 'true');
    choose('schnellstmöglich'); choose('Telefonische Beratung'); expect(next()).toHaveAttribute('aria-disabled', 'true');
  });
  it('erhält echte Mehrfachauswahl ohne Auto-Wechsel', async () => {
    await needs(); vi.useFakeTimers();
    for (const name of ['schnellstmöglich', '2–4 Wochen', 'Telefonische Beratung', 'WhatsApp Beratung', 'NiSV Ausbildung', 'Laserschulung']) choose(name);
    act(() => { vi.advanceTimersByTime(2500); });
    for (const name of ['schnellstmöglich', '2–4 Wochen', 'Telefonische Beratung', 'WhatsApp Beratung', 'NiSV Ausbildung', 'Laserschulung']) expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    choose('NiSV Ausbildung'); expect(screen.getByRole('button', { name: 'NiSV Ausbildung' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('zeigt alle Profilfelder gleichzeitig; Vorname und Firma sind optional', async () => {
    await profile();
    for (const label of [t().first_name, t().last_name, t().company, t().email, t().phone]) expect(screen.getByText(label)).toBeInTheDocument();
    expect(next()).toHaveAttribute('aria-disabled', 'true'); fill(t().last_name, 'Raster'); expect(next()).toHaveAttribute('aria-disabled', 'true');
    fill(t().email, 'profile@example.invalid'); expect(next()).toHaveAttribute('aria-disabled', 'true'); fill(t().phone, '1711234567'); expect(next()).toHaveAttribute('aria-disabled', 'false');
    fireEvent.click(next()); expect(screen.getByRole('heading', { name: t().notes_title })).toBeInTheDocument();
  });
  it('validiert optionale Eingaben, E-Mail und Telefon am jeweiligen Feld', async () => {
    await profile(); requiredProfile();
    expect(fill(t().first_name, 'T3st')).toHaveAttribute('aria-invalid', 'true'); expect(next()).toHaveAttribute('aria-disabled', 'true'); fill(t().first_name, '');
    expect(fill(t().email, 'kein-email')).toHaveAttribute('aria-invalid', 'true'); expect(next()).toHaveAttribute('aria-disabled', 'true'); fill(t().email, 'profile@example.invalid');
    expect(fill(t().phone, '123')).toHaveAttribute('aria-invalid', 'true'); expect(next()).toHaveAttribute('aria-disabled', 'true');
  });
  it('behält Firmen-Sichtbarkeit, Label- und Placeholder-Overrides', async () => {
    fixture.layout.fields = { company: { hidden: true }, email: { label: 'Kontaktmail', placeholder: 'Ihre Mail' } };
    await profile(); expect(screen.queryByText(t().company)).not.toBeInTheDocument(); expect(screen.getByPlaceholderText('Ihre Mail')).toBeInTheDocument();
    requiredProfile('Kontaktmail'); expect(next()).toHaveAttribute('aria-disabled', 'false');
  });
  it('verlangt eine gültige individuelle Ländervorwahl', async () => {
    await profile(); requiredProfile(); fireEvent.change(screen.getByRole('combobox'), { target: { value: '__custom__' } });
    expect(next()).toHaveAttribute('aria-disabled', 'true'); fireEvent.change(screen.getByPlaceholderText('+000'), { target: { value: '+49' } }); expect(next()).toHaveAttribute('aria-disabled', 'false');
  });
  it('hat fünf Kapitel und erhält Eingaben und Fortschritt beim Zurückgehen', async () => {
    await needs(); expect(screen.getByText('40 %')).toBeInTheDocument(); choose('schnellstmöglich'); choose('Telefonische Beratung'); fireEvent.click(next());
    expect(screen.getByText('60 %')).toBeInTheDocument(); requiredProfile(); fireEvent.click(next()); expect(screen.getByText('80 %')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Notiz' } }); choose(t().back); expect(screen.getByDisplayValue('profile@example.invalid')).toBeInTheDocument(); choose(t().back);
    expect(screen.getByRole('button', { name: 'schnellstmöglich' })).toHaveAttribute('aria-pressed', 'true'); fireEvent.click(next()); fireEvent.click(next()); expect(screen.getByRole('textbox')).toHaveValue('Notiz');
    fireEvent.click(next()); expect(screen.getByText('100 %')).toBeInTheDocument();
  });
  it('Nachricht ist optional, begrenzt auf 2000 Zeichen und separat validiert', async () => {
    await profile(); requiredProfile(); fireEvent.click(next()); const message = screen.getByRole('textbox'); expect(message).toHaveAttribute('maxlength', '2000'); expect(next()).toHaveAttribute('aria-disabled', 'false');
    fireEvent.change(message, { target: { value: 'x'.repeat(2001) } }); expect(next()).toHaveAttribute('aria-disabled', 'true'); expect(message).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(message, { target: { value: 'x'.repeat(2000) } }); expect(next()).toHaveAttribute('aria-disabled', 'false'); expect(screen.getByText('2000/2000')).toBeInTheDocument();
  });
  it('behält Admin-Titel, Optionsreihenfolge und ausgeblendete Studio-Beratung', async () => {
    fixture.layout.steps = { '3': { title: 'Individueller Bedarf', sub: 'Konfigurierter Hinweis' } };
    fixture.layout.options = { consultation: { order: ['WhatsApp Beratung', 'Telefonische Beratung'], hidden: ['Studio Beratung'] }, delivery: { extra: ['Nach Absprache'] } };
    await needs(); expect(screen.getByRole('heading', { name: 'Individueller Bedarf' })).toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Studio Beratung' })).not.toBeInTheDocument();
    choose('Nach Absprache'); choose('Telefonische Beratung'); expect(next()).toHaveAttribute('aria-disabled', 'false');
  });
  it('kein fingiertes Consent; Turnstile muss auch bei Nichterreichbarkeit bestehen bleiben', async () => {
    await finish(); expect(screen.queryByRole('checkbox')).not.toBeInTheDocument(); expect(screen.getByRole('link', { name: t().privacy_link })).toHaveAttribute('href', 'https://alix-lasers.de/datenschutz');
    const send = screen.getByRole('button', { name: t().send }); expect(send).toHaveAttribute('aria-disabled', 'true'); choose('Test unavailable'); expect(send).toHaveAttribute('aria-disabled', 'true');
    choose('Test captcha'); expect(send).toHaveAttribute('aria-disabled', 'false'); fireEvent.click(send); await screen.findByText(t().done_text);
    expect(fixture.invoke).toHaveBeenCalledWith('sales-wizard-submit', { body: expect.objectContaining({ request_contract: 'alix-premium-consultation/1', request_purpose: 'requested_consultation', consent_data: null, consent_contact: null, request_message: 'Synthetische Nachricht', turnstile_token: 'synthetic-captcha', consultation_type: 'Telefonische Beratung' }) });
  });
  it('zeigt bei fehlgeschlagenem Versand keine Dankeseite und keinen Kontaktbereich', async () => {
    fixture.invoke.mockResolvedValue({ data: { error: 'captcha_failed' }, error: null }); await finish(); choose('Test captcha'); choose(t().send); await screen.findByText('captcha_failed'); expect(screen.getByTestId('captcha-reset')).toHaveTextContent('1'); expect(screen.getByRole('button', { name: t().send })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(t().contact_title)).not.toBeInTheDocument(); expect(screen.queryByText(t().done_text)).not.toBeInTheDocument();
  });
  for (const lang of ['de', 'en', 'es', 'ru'] as const) it(`Dankeseite und Anfragevertrag in ${lang}, keine echten Kontakte`, async () => {
    fixture.lang = lang; await finish(); expect(screen.queryByText(t().contact_title)).not.toBeInTheDocument(); choose('Test captcha'); choose(t().send); await screen.findByText(t().done_text);
    expect(screen.getByRole('link', { name: '+49 30 577 127 45' })).toHaveAttribute('href', 'tel:+493057712745');
    const wa = screen.getByRole('link', { name: `${t().contact_whatsapp}: +49 171 165 1000` }); expect(wa).toHaveAttribute('href', 'https://wa.me/491711651000'); expect(wa).toHaveAttribute('target', '_blank'); expect(wa).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText(/Alix Lasers GmbH/)).toHaveTextContent(t().contact_country); expect(fixture.invoke).toHaveBeenCalledTimes(1);
  });
  for (const category of ['Alix Beauty Geräte', 'Luxme Germany']) {
    it(`übernimmt ${category} ohne erfundene Geräteempfehlungen in Schwerpunkt und Anfrage`, async () => {
      await needs(category);
      expect(screen.getByText(`Schwerpunkt: ${category}`)).toBeInTheDocument();
      choose('schnellstmöglich'); choose('Telefonische Beratung'); fireEvent.click(next()); requiredProfile(); fireEvent.click(next()); fireEvent.click(next()); choose('Test captcha'); choose(t().send);
      await screen.findByText(t().done_text);
      const body = fixture.invoke.mock.calls[0][1].body;
      expect(body.interests).toEqual([category]);
      expect(body.additional_interests).toEqual([`Kategorie: ${category}`]);
      expect(body.notes).toContain(`consultation_category: ${category}`);
      expect(body.notes).toContain('Empfohlene Systeme: —\n');
    });
  }
  it('Anwendung: Mehrfachwahl, Abwahl, Weiter-Sperre, kein Auto-Wechsel und Erhalt bei Zurück', async () => {
    await start(); vi.useFakeTimers();
    const card = (k: string) => screen.getByRole('button', { name: new RegExp(t().categories[k]) });
    expect(screen.getByText(t().c2_sub)).toHaveTextContent('einen oder mehrere');
    expect(next()).toHaveAttribute('aria-disabled', 'true'); fireEvent.click(next()); expect(screen.queryByText(t().g_delivery)).not.toBeInTheDocument();
    for (const c of PREMIUM_CATEGORIES) fireEvent.click(card(c.key));
    act(() => { vi.advanceTimersByTime(3000); }); vi.useRealTimers();
    expect(screen.queryByText(t().g_delivery)).not.toBeInTheDocument(); expect(screen.queryByText(t().analyzing)).not.toBeInTheDocument();
    for (const c of PREMIUM_CATEGORIES) expect(card(c.key)).toHaveAttribute('aria-pressed', 'true');
    for (const c of PREMIUM_CATEGORIES) fireEvent.click(card(c.key));
    for (const c of PREMIUM_CATEGORIES) expect(card(c.key)).toHaveAttribute('aria-pressed', 'false');
    expect(next()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(card('Luxme Germany')); fireEvent.click(card('Haarentfernung')); fireEvent.click(card('Tattoo & Pigment')); fireEvent.click(card('Tattoo & Pigment'));
    expect(next()).toHaveAttribute('aria-disabled', 'false'); fireEvent.click(next());
    expect(screen.getByText('Schwerpunkt: Haarentfernung · Luxme Germany')).toBeInTheDocument();
    choose(t().back);
    expect(card('Haarentfernung')).toHaveAttribute('aria-pressed', 'true'); expect(card('Luxme Germany')).toHaveAttribute('aria-pressed', 'true'); expect(card('Tattoo & Pigment')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(card('Haarentfernung')); fireEvent.click(card('Alix Beauty Geräte')); fireEvent.click(next());
    expect(screen.getByText('Schwerpunkt: Alix Beauty Geräte · Luxme Germany')).toBeInTheDocument();
  });
  it('sendet alle gewählten Kategorien kanonisch geordnet, Empfehlungen vereint und dedupliziert', async () => {
    await start();
    for (const k of ['Tattoo & Pigment', 'Luxme Germany', 'Haarentfernung']) choose(new RegExp(t().categories[k]));
    fireEvent.click(next()); choose('schnellstmöglich'); choose('Telefonische Beratung'); fireEvent.click(next()); requiredProfile(); fireEvent.click(next()); fireEvent.click(next()); choose('Test captcha'); choose(t().send);
    await screen.findByText(t().done_text);
    const body = fixture.invoke.mock.calls[0][1].body;
    expect(body.interests).toEqual(['Haarentfernung', 'Tattoo & Pigment', 'Luxme Germany']);
    expect(body.additional_interests).toEqual(['Kategorie: Haarentfernung', 'Kategorie: Tattoo & Pigment', 'Kategorie: Luxme Germany']);
    expect(body.notes).toContain('consultation_category: Haarentfernung, Tattoo & Pigment, Luxme Germany');
    const rec = body.notes.split('\n').find((l: string) => l.startsWith('Empfohlene Systeme: '))!.slice(20).split(', ');
    expect(rec.filter((n: string) => n === 'Alix Lumina')).toHaveLength(1); expect(rec).toHaveLength(10); expect(new Set(rec).size).toBe(10);
  });
  for (const lang of ['de', 'en', 'es', 'ru'] as const) it(`Untertitel nennt Mehrfachauswahl in ${lang}`, async () => {
    fixture.lang = lang; await start();
    expect(screen.getByText(t().c2_sub)).toHaveTextContent({ de: 'einen oder mehrere', en: 'one or more', es: 'una o varias', ru: 'одно или несколько' }[lang]);
  });
});
