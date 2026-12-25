import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PremiumTurnstile, {
  MAX_AUTO_RETRIES, SCRIPT_TIMEOUT_MS, __resetTurnstileScriptForTests,
  classifyTurnstileError, isRetryableTurnstileError, loadTurnstileScript,
} from './PremiumTurnstile';

type Opts = Record<string, any>;
function fakeApi() {
  const state = { opts: null as Opts | null, renders: 0 };
  const api = {
    render: vi.fn((_el: HTMLElement, opts: Opts) => { state.opts = opts; state.renders += 1; return `w${state.renders}`; }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  return { api, state };
}
const scriptTag = () => document.head.querySelector('script[data-premium-turnstile]') as HTMLScriptElement | null;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('PremiumTurnstile', () => {
  beforeEach(() => { __resetTurnstileScriptForTests(); delete (window as any).turnstile; document.head.querySelectorAll('script[data-premium-turnstile]').forEach((s) => s.remove()); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete (window as any).turnstile; });

  it('ordnet Fehlercodes zu und wiederholt Einrichtungsfehler nie automatisch', () => {
    expect(classifyTurnstileError('110200')).toBe('hostname');
    expect(classifyTurnstileError('110100')).toBe('config');
    expect(classifyTurnstileError('400020')).toBe('config');
    expect(classifyTurnstileError('200500')).toBe('challenge');
    expect(classifyTurnstileError('600010')).toBe('challenge');
    expect(classifyTurnstileError('script')).toBe('script');
    expect(isRetryableTurnstileError('110200')).toBe(false);
    expect(isRetryableTurnstileError('300030')).toBe(true);
  });

  it('Skript-Ladefehler wird abgewiesen und ein neuer Versuch lädt erneut', async () => {
    const first = loadTurnstileScript(); scriptTag()!.dispatchEvent(new Event('error'));
    await expect(first).rejects.toThrow('turnstile_script_unavailable'); expect(scriptTag()).toBeNull();
    const second = loadTurnstileScript(); expect(scriptTag()).not.toBeNull();
    (window as any).turnstile = fakeApi().api; scriptTag()!.dispatchEvent(new Event('load')); await expect(second).resolves.toBeUndefined();
  });

  it('Skript-Zeitüberschreitung zeigt Fehler, Kontaktalternative und liefert keinen Token', async () => {
    vi.useFakeTimers(); const onToken = vi.fn();
    render(<PremiumTurnstile lang="de" onToken={onToken} phoneHref="tel:+493057712745" phoneLabel="+49 30 577 127 45" />);
    expect(screen.getByRole('status')).toHaveTextContent('Sicherheitsprüfung wird geladen');
    await act(async () => { vi.advanceTimersByTime(SCRIPT_TIMEOUT_MS + 1); }); await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('konnte nicht geladen werden');
    expect(screen.getByRole('alert')).toHaveTextContent('Fehlercode: script');
    expect(screen.getByRole('link', { name: '+49 30 577 127 45' })).toHaveAttribute('href', 'tel:+493057712745');
    expect(onToken.mock.calls.every(([v]) => v === null)).toBe(true);
  });

  it('rendert explizit mit Sitekey, meldet Token, setzt ihn bei Ablauf und Zeitüberschreitung zurück', async () => {
    const { api, state } = fakeApi(); (window as any).turnstile = api; const onToken = vi.fn();
    render(<PremiumTurnstile lang="en" onToken={onToken} />); await flush();
    expect(api.render).toHaveBeenCalledTimes(1);
    expect(state.opts).toMatchObject({ sitekey: expect.stringMatching(/^0x4/), language: 'en', retry: 'never', 'refresh-expired': 'auto', action: 'premium_consultation' });
    act(() => state.opts!.callback('tok-1')); expect(onToken).toHaveBeenLastCalledWith('tok-1');
    act(() => state.opts!['expired-callback']()); expect(onToken).toHaveBeenLastCalledWith(null);
    act(() => state.opts!.callback('tok-2')); act(() => state.opts!['timeout-callback']()); expect(onToken).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('nicht freigeschaltete Adresse (110200): kein automatischer Versuch, Code sichtbar, Klick startet neu', async () => {
    const { api, state } = fakeApi(); (window as any).turnstile = api; const onToken = vi.fn();
    render(<PremiumTurnstile lang="de" onToken={onToken} />); await flush();
    let handled: unknown; act(() => { handled = state.opts!['error-callback']('110200'); });
    expect(handled).toBe(true); expect(api.reset).not.toHaveBeenCalled(); expect(api.remove).toHaveBeenCalledWith('w1');
    expect(screen.getByRole('alert')).toHaveTextContent('noch nicht freigeschaltet'); expect(screen.getByRole('alert')).toHaveTextContent('Fehlercode: 110200');
    expect(onToken).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Sicherheitsprüfung erneut versuchen' })); await flush();
    expect(api.render).toHaveBeenCalledTimes(2); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('vorübergehende Fehler: begrenzte automatische Wiederholung, danach Fehleranzeige', async () => {
    const { api, state } = fakeApi(); (window as any).turnstile = api;
    render(<PremiumTurnstile lang="de" onToken={vi.fn()} />); await flush();
    for (let i = 0; i < MAX_AUTO_RETRIES; i++) act(() => { state.opts!['error-callback']('300030'); });
    expect(api.reset).toHaveBeenCalledTimes(MAX_AUTO_RETRIES); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => { state.opts!['error-callback']('300030'); });
    expect(api.reset).toHaveBeenCalledTimes(MAX_AUTO_RETRIES); expect(screen.getByRole('alert')).toHaveTextContent('Fehlercode: 300030');
  });

  it('resetSignal verwirft den Token und rendert neu; Abbau entfernt das Widget', async () => {
    const { api, state } = fakeApi(); (window as any).turnstile = api; const onToken = vi.fn();
    const view = render(<PremiumTurnstile lang="de" onToken={onToken} resetSignal={0} />); await flush();
    act(() => state.opts!.callback('tok-1'));
    view.rerender(<PremiumTurnstile lang="de" onToken={onToken} resetSignal={1} />); await flush();
    expect(onToken).toHaveBeenLastCalledWith(null); expect(api.remove).toHaveBeenCalledWith('w1'); expect(api.render).toHaveBeenCalledTimes(2);
    view.unmount(); expect(api.remove).toHaveBeenCalledWith('w2');
  });
});
