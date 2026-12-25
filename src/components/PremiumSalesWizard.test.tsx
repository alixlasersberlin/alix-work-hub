import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PremiumSalesWizard from './PremiumSalesWizard';

const fixture = vi.hoisted(() => ({
  layout: { order: [3, 1, 2, 4], steps: {}, options: {}, fields: {} } as any,
  invoke: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: fixture.invoke } } }));
vi.mock('@/components/Turnstile', () => ({ default: () => null }));
vi.mock('@/lib/beratung/formSettings', () => ({ loadBeratungFormOverride: async () => ({}) }));
vi.mock('@/lib/beratung/formLayout', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/beratung/formLayout')>(),
  loadBeratungLayoutFor: async () => fixture.layout,
}));
vi.mock('@/i18n/premium-wizard', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/i18n/premium-wizard')>();
  return { ...original, usePremiumLang: () => ({ lang: 'de', setLang: vi.fn(), t: original.P_DICT.de }) };
});

beforeEach(() => {
  fixture.layout = { order: [3, 1, 2, 4], steps: {}, options: {}, fields: {} };
  fixture.invoke.mockReset();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

async function openNeeds() {
  render(<PremiumSalesWizard publicMode={false} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Beratung starten' })).toBeInTheDocument());
  // Allow the synthetic admin configuration to resolve before starting.
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Beratung starten' }));
  await screen.findByText('Gewünschter Lieferzeitraum (Mehrfachauswahl) *');
}
const next = () => screen.getByRole('button', { name: 'Weiter' });
const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('Premium-Bedarf: gemeinsame Auswahl und separate Nachricht', () => {
  it('verlangt mindestens eine Lieferung UND Beratungsart', async () => {
    await openNeeds();
    expect(next()).toHaveAttribute('aria-disabled', 'true');
    choose('schnellstmöglich');
    expect(next()).toHaveAttribute('aria-disabled', 'true');
    choose('Telefonische Beratung');
    expect(next()).toHaveAttribute('aria-disabled', 'false');
    choose('schnellstmöglich');
    expect(next()).toHaveAttribute('aria-disabled', 'true');
    choose('schnellstmöglich');
    choose('Telefonische Beratung');
    expect(next()).toHaveAttribute('aria-disabled', 'true');
  });

  it('lässt weitere Interessen optional und meldet beide fehlenden Pflichtgruppen', async () => {
    await openNeeds();
    fireEvent.click(next());
    expect(screen.getByText('Bitte mindestens einen Lieferzeitraum wählen.')).toBeInTheDocument();
    expect(screen.getByText('Bitte mindestens eine Beratungsart wählen.')).toBeInTheDocument();
    choose('schnellstmöglich'); choose('Telefonische Beratung');
    fireEvent.click(next());
    expect(screen.getByText('Ihre Nachricht (optional)')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(next()).toHaveAttribute('aria-disabled', 'false');
    expect(fixture.invoke).not.toHaveBeenCalled();
  });

  it('erhält Mehrfachauswahl in allen Gruppen ohne automatischen Seitenwechsel', async () => {
    await openNeeds();
    vi.useFakeTimers();
    for (const name of ['schnellstmöglich', '2–4 Wochen', 'Telefonische Beratung', 'WhatsApp Beratung', 'NiSV Ausbildung', 'Laserschulung']) choose(name);
    act(() => { vi.advanceTimersByTime(2500); });
    for (const name of ['schnellstmöglich', '2–4 Wochen', 'Telefonische Beratung', 'WhatsApp Beratung', 'NiSV Ausbildung', 'Laserschulung']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    }
    expect(screen.queryByText('Ihre Nachricht (optional)')).not.toBeInTheDocument();
    choose('NiSV Ausbildung');
    expect(screen.getByRole('button', { name: 'NiSV Ausbildung' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('hat genau zwei Unterschritte, erhält Antworten beim Zurückgehen und berechnet den Fortschritt', async () => {
    await openNeeds();
    expect(screen.getByText('13 %')).toBeInTheDocument();
    choose('schnellstmöglich'); choose('Telefonische Beratung'); choose('Laserschulung');
    fireEvent.click(next());
    expect(screen.getByText('25 %')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Synthetische Nachricht' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByText('13 %')).toBeInTheDocument();
    for (const name of ['schnellstmöglich', 'Telefonische Beratung', 'Laserschulung']) expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(next());
    expect(screen.getByRole('textbox')).toHaveValue('Synthetische Nachricht');
    fireEvent.click(next());
    expect(screen.getByRole('heading', { name: 'IHRE KONTAKTDATEN' })).toBeInTheDocument();
  });

  it('behält die Nachrichtenvalidierung im zweiten Unterschritt', async () => {
    await openNeeds();
    choose('schnellstmöglich'); choose('Telefonische Beratung'); fireEvent.click(next());
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x'.repeat(2001) } });
    expect(next()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(next());
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x'.repeat(2000) } });
    expect(next()).toHaveAttribute('aria-disabled', 'false');
  });

  it('verwendet weiterhin Admin-Titel und konfigurierte Auswahloptionen', async () => {
    fixture.layout.steps = { '3': { title: 'Individueller Bedarf', sub: 'Konfigurierter Hinweis' } };
    fixture.layout.options = { delivery: { order: ['2–4 Wochen', 'schnellstmöglich'], hidden: ['4–8 Wochen'], extra: ['Nach Absprache'] } };
    await openNeeds();
    expect(screen.getByRole('heading', { name: 'Individueller Bedarf' })).toBeInTheDocument();
    expect(screen.getByText('Konfigurierter Hinweis')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '4–8 Wochen' })).not.toBeInTheDocument();
    choose('Nach Absprache'); choose('Telefonische Beratung');
    expect(next()).toHaveAttribute('aria-disabled', 'false');
  });
});