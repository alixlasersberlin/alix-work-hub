import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { ThemeProvider, bootTheme, parseTheme, useTheme } from './useTheme';
import ThemeSelector from '@/components/ThemeSelector';

function Toggle() {
  const { toggleTheme } = useTheme();
  return <button onClick={toggleTheme}>Wechseln</button>;
}

describe('Erscheinungsbild', () => {
  beforeEach(() => { cleanup(); localStorage.clear(); document.documentElement.className = ''; });
  it('verwendet Hell als Vorgabe und erhält gültige gespeicherte Auswahl', () => {
    expect(parseTheme(null)).toBe('light');
    expect(parseTheme('unknown')).toBe('light');
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme('dark')).toBe('dark');
  });
  it('wechselt beide Ansichten, speichert sie und stellt sie nach erneutem Öffnen wieder her', () => {
    const { unmount } = render(<ThemeProvider><ThemeSelector /></ThemeProvider>);
    expect(screen.getByRole('button', { name: /^Hell$/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /^Dunkel$/ }));
    expect(document.documentElement).toHaveClass('dark');
    expect(document.documentElement).not.toHaveClass('light');
    expect(localStorage.getItem('app-theme')).toBe('dark');
    unmount();
    render(<ThemeProvider><ThemeSelector /><Toggle /></ThemeProvider>);
    expect(screen.getByRole('button', { name: /^Dunkel$/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Wechseln' }));
    expect(document.documentElement).toHaveClass('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(localStorage.getItem('app-theme')).toBe('light');
  });
  it('wendet die gespeicherte Auswahl bereits vor dem ersten Rendern an', () => {
    localStorage.setItem('app-theme', 'dark');
    bootTheme();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });
  it('synchronisiert die Auswahl mit einem anderen geöffneten Fenster', () => {
    render(<ThemeProvider><ThemeSelector /></ThemeProvider>);
    fireEvent(window, new StorageEvent('storage', { key: 'app-theme', newValue: 'dark' }));
    expect(screen.getByRole('button', { name: /^Dunkel$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});