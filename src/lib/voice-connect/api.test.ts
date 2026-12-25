import { beforeEach, describe, expect, it, vi } from 'vitest';
import { voiceAdmin, VOICE_LOGIN_REQUIRED } from './api';

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn(), invoke: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: mocks.getSession, refreshSession: mocks.refreshSession },
  functions: { invoke: mocks.invoke },
} }));
const session = (token = 'synthetic-session', expires_at = Math.floor(Date.now() / 1000) + 3600) => ({ access_token: token, expires_at });
const result = (value: unknown, error: unknown = null) => ({ data: { session: value }, error });

describe('Voice Admin Anmeldung', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue(result(session()));
    mocks.invoke.mockResolvedValue({ data: { success: true }, error: null });
  });
  it('sendet ohne Sitzung keinen anonymen Funktionsaufruf', async () => {
    mocks.getSession.mockResolvedValue(result(null));
    await expect(voiceAdmin({ action: 'callbacks_list' })).rejects.toThrow(VOICE_LOGIN_REQUIRED);
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.refreshSession).not.toHaveBeenCalled();
  });
  it('wartet auf die Anmeldung und übermittelt deren Token ausdrücklich', async () => {
    let resolve: (value: unknown) => void;
    mocks.getSession.mockReturnValue(new Promise(r => { resolve = r; }));
    const request = voiceAdmin({ action: 'callbacks_list' });
    expect(mocks.invoke).not.toHaveBeenCalled();
    resolve!(result(session()));
    await expect(request).resolves.toEqual({ success: true });
    expect(mocks.invoke).toHaveBeenCalledWith('voice-connect-admin', {
      body: { action: 'callbacks_list' }, headers: { Authorization: 'Bearer synthetic-session' },
    });
  });
  it('erneuert eine bald ablaufende Sitzung vor dem einzigen Schreibaufruf', async () => {
    mocks.getSession.mockResolvedValue(result(session('old-synthetic', 1)));
    mocks.refreshSession.mockResolvedValue(result(session('new-synthetic')));
    await voiceAdmin({ action: 'callback_update', id: 'synthetic' });
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke.mock.calls[0][1].headers.Authorization).toBe('Bearer new-synthetic');
  });
  it.each([result(null, new Error('expired')), result(null)])('ruft bei gescheiterter Erneuerung nichts auf', async refreshed => {
    mocks.getSession.mockResolvedValue(result(session('old-synthetic', 1)));
    mocks.refreshSession.mockResolvedValue(refreshed);
    await expect(voiceAdmin({ action: 'callback_delete' })).rejects.toThrow(VOICE_LOGIN_REQUIRED);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('gibt 401 verständlich aus, ohne einen Schreibvorgang erneut zu senden', async () => {
    mocks.invoke.mockResolvedValue({ error: { context: { status: 401 } } });
    await expect(voiceAdmin({ action: 'callback_update' })).rejects.toThrow(VOICE_LOGIN_REQUIRED);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.refreshSession).not.toHaveBeenCalled();
  });
  it('unterscheidet fehlende Berechtigung von fehlender Anmeldung', async () => {
    mocks.invoke.mockResolvedValue({ error: { context: { status: 403 } } });
    await expect(voiceAdmin({ action: 'callbacks_list' })).rejects.toThrow('aktiver, berechtigter Deutschland-Zugang');
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });
  it('wiederholt auch ungewisse Fehler nicht', async () => {
    mocks.invoke.mockResolvedValue({ error: { context: { status: 503, json: async () => ({ error: 'unavailable' }) } } });
    await expect(voiceAdmin({ action: 'callback_update' })).rejects.toThrow('unavailable');
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });
});