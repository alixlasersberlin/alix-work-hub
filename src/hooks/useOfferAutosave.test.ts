import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOfferAutosave } from './useOfferAutosave';

describe('offer autosave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const setup = (overrides = {}) => {
    const onSave = vi.fn().mockResolvedValue(true);
    const props = { ready: true, canSave: true, fingerprint: 'first', initiallyDirty: true, onSave, ...overrides };
    return { ...renderHook(p => useOfferAutosave(p), { initialProps: props }), onSave, props };
  };

  it('saves after exactly five minutes, not before, and skips unchanged data', async () => {
    const { onSave } = setup();
    await advance(299999);
    expect(onSave).not.toHaveBeenCalled();
    await advance(1);
    expect(onSave).toHaveBeenCalledTimes(1);
    await advance(300000);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
  it('manual saving restarts the five-minute deadline', async () => {
    const { result, rerender, props, onSave } = setup();
    await advance(240000);
    act(() => result.current('first'));
    rerender({ ...props, fingerprint: 'changed' });
    await advance(299999);
    expect(onSave).not.toHaveBeenCalled();
    await advance(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
  it('does not save loaded unchanged offers or blocked/incomplete offers', async () => {
    const { rerender, props, onSave } = setup({ initiallyDirty: false });
    await advance(300000);
    expect(onSave).not.toHaveBeenCalled();
    rerender({ ...props, fingerprint: 'changed', canSave: false });
    await advance(300000);
    expect(onSave).not.toHaveBeenCalled();
    rerender({ ...props, fingerprint: 'changed' });
    await advance(300000);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
  it('preserves changes made during saving and prevents overlapping saves', async () => {
    let finish: (value: boolean) => void = () => {};
    const pending = new Promise<boolean>(resolve => { finish = resolve; });
    const { onSave, rerender, props } = setup();
    onSave.mockReturnValueOnce(pending);
    await advance(300000);
    rerender({ ...props, fingerprint: 'changed during save' });
    await advance(300000);
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => { finish(true); await pending; });
    await advance(300000);
    expect(onSave).toHaveBeenCalledTimes(2);
  });
  it('stops when the editor closes and never saves before initialization', async () => {
    const { unmount, onSave } = setup({ ready: false });
    await advance(300000);
    expect(onSave).not.toHaveBeenCalled();
    unmount();
    await advance(300000);
    expect(onSave).not.toHaveBeenCalled();
  });
});