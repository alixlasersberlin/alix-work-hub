import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = { roles: [] as string[], loading: false, user: { id: 'u1' } as { id: string } | null, profile: { full_name: 'Test' }, signOut: vi.fn() };
const access = { grants: null as Set<string> | null, grantsReady: true };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/useMenuAccess', () => ({ useMenuAccess: () => ({ roles: auth.roles, limits: { grants: access.grants, atOnly: false }, ready: !auth.loading && !!auth.user && access.grantsReady }) }));
vi.mock('@/hooks/useKiWatchPreference', () => ({ useKiWatchPreference: () => ({ enabled: true, ready: true, saving: false, setEnabled: vi.fn() }) }));
vi.mock('@/components/infinity/NotificationCenter', () => ({ NotificationCenter: () => <button aria-label="Benachrichtigungen" /> }));

import StartScreen from './StartScreen';

const show = () => render(<MemoryRouter><StartScreen /></MemoryRouter>);
const card = (id: string) => screen.getByTestId(`start-card-${id}`);

describe('Startbildschirm', () => {
  beforeEach(() => { auth.roles = []; auth.loading = false; auth.user = { id: 'u1' }; access.grants = null; access.grantsReady = true; localStorage.clear(); });

  it('zeigt die freigegebenen Texte und genau fünf Karten in Reihenfolge', () => {
    auth.roles = ['Super Admin'];
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'Willkommen bei ALIXWORK' })).toBeInTheDocument();
    expect(screen.getByText('Wähle deinen Arbeitsbereich.')).toBeInTheDocument();
    expect(screen.getByText('ALIXWORK 2027 · ALIX LASERS GROUP')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Auftragsverwaltung', 'Buchhaltung', 'Service', 'MDR / CE', 'Administration']);
    expect(screen.getAllByTestId(/^start-card-/)).toHaveLength(5);
    expect(card('buchhaltung')).toHaveStyle({ backgroundColor: '#135344' });
    expect(within(card('administration')).getByText('Zugang ausschließlich für Super-Admins')).toBeInTheDocument();
  });

  it('öffnet Administration nur für echte Super Admins', () => {
    auth.roles = ['Super Admin'];
    show();
    expect(card('administration').tagName).toBe('A');
    expect(card('administration')).toHaveAttribute('href', '/bereich/administration');
  });

  it('sperrt Administration für Admin – nicht anklickbar und nicht per Tastatur erreichbar', () => {
    auth.roles = ['Admin'];
    show();
    const el = card('administration');
    expect(el.tagName).toBe('DIV');
    expect(el).toHaveAttribute('aria-disabled', 'true');
    expect(el).not.toHaveAttribute('tabindex');
    expect(el).not.toHaveAttribute('href');
    expect(card('auftraege').tagName).toBe('A');
  });

  it('sperrt alle Karten, solange Rollen laden oder fehlen', () => {
    auth.roles = ['Super Admin']; auth.loading = true;
    const { unmount } = show();
    expect(screen.getAllByTestId(/^start-card-/).every(c => c.tagName === 'DIV')).toBe(true);
    unmount();
    auth.loading = false; auth.roles = [];
    show();
    expect(screen.getAllByTestId(/^start-card-/).every(c => c.getAttribute('aria-disabled') === 'true')).toBe(true);
  });

  it('beachtet hinterlegte Einzelfreigaben und sperrt, solange sie laden', () => {
    auth.roles = ['Admin']; access.grants = new Set(['/finance/rechnungen']);
    const { unmount } = show();
    expect(card('buchhaltung').tagName).toBe('A');
    expect(card('service').tagName).toBe('DIV');
    unmount();
    access.grantsReady = false;
    show();
    expect(screen.getAllByTestId(/^start-card-/).every(c => c.tagName === 'DIV')).toBe(true);
  });

  it('gibt Karten nur nach bestehenden Rechten frei', () => {
    auth.roles = ['Buchhaltung EU'];
    show();
    expect(card('buchhaltung').tagName).toBe('A');
    expect(card('administration').tagName).toBe('DIV');
  });
});
