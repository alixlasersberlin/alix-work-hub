import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn(), invoke: vi.fn(), error: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: mocks.getSession, getUser: mocks.getUser },
  functions: { invoke: mocks.invoke },
} }));
vi.mock('sonner', () => ({ toast: { error: mocks.error } }));
import { useDrivingTimes } from './useDrivingTimes';
import { LOST_LOGIN_TEXT } from './useLostLoginNotice';

const orders = [{ id: 'order-1', shipping_address: { street: 'Teststraße 1', city: 'Berlin' } }];

describe('Fahrzeitberechnung und Anmeldung', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'test-token' } }, error: null });
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    mocks.invoke.mockResolvedValue({ data: { results: {} }, error: null });
  });

  it('ruft ohne Anmeldung keine geschützte Berechnung auf', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const { result } = renderHook(useDrivingTimes);
    await act(async () => { await result.current.fetchDrivingTimes(orders); });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith(LOST_LOGIN_TEXT, { id: 'lost-login' });
    expect(result.current.loading).toBe(false);
  });

  it('erkennt eine widerrufene Sitzung trotz lokal vorhandenem Token', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { status: 403, code: 'session_not_found' } });
    const { result } = renderHook(useDrivingTimes);
    await act(async () => { await result.current.fetchDrivingTimes(orders); });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith(LOST_LOGIN_TEXT, { id: 'lost-login' });
    expect(localStorage.getItem('dt_v1_order-1')).toBeNull();
  });

  it('berechnet bei gültiger Sitzung und übernimmt das Ergebnis', async () => {
    const driving = { duration_text: '20 Min.', duration_seconds: 1200, distance_text: '10 km' };
    mocks.invoke.mockResolvedValue({ data: { results: { 'order-1': driving } }, error: null });
    const { result } = renderHook(useDrivingTimes);
    await act(async () => { await result.current.fetchDrivingTimes(orders); });
    expect(mocks.invoke).toHaveBeenCalledWith('calculate-driving-time', { body: { destinations: [{ id: 'order-1', address: 'Teststraße 1, Berlin' }] } });
    expect(result.current.drivingTimes['order-1']).toEqual(driving);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('zeigt bei zwischenzeitlichem Sitzungsende einen Hinweis ohne erneuten Aufruf', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { context: { status: 401 } } });
    const { result } = renderHook(useDrivingTimes);
    await act(async () => { await result.current.fetchDrivingTimes(orders); });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.error).toHaveBeenCalledWith(LOST_LOGIN_TEXT, { id: 'lost-login' });
    expect(result.current.loading).toBe(false);
    expect(localStorage.getItem('dt_v1_order-1')).toBeNull();
  });

  it('meldet Verbindungsprobleme nicht als abgelaufene Anmeldung', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { status: 503 } });
    const { result } = renderHook(useDrivingTimes);
    await act(async () => { await result.current.fetchDrivingTimes(orders); });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith('Die Anmeldung konnte nicht geprüft werden. Bitte versuchen Sie die Fahrzeitberechnung später erneut.');
  });
});