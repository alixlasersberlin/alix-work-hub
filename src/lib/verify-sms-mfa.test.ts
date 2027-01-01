import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getSession } } }));
import { verifySmsMfa } from './verify-sms-mfa';

describe('SMS MFA feedback (synthetic requests only)', () => {
  const request = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', request);
    getSession.mockResolvedValue({ data: { session: { access_token: 'synthetic-token' } }, error: null });
  });
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ['wrong_code', 400, 'Der Code ist nicht korrekt.'],
    ['no_pending_code', 400, 'Der Code ist abgelaufen'],
    ['too_many_attempts', 429, 'Zu viele Fehlversuche.'],
    ['Unauthorized', 401, 'Ihre Sitzung ist abgelaufen.'],
  ])('rejects %s with actionable feedback', async (error, status, message) => {
    request.mockResolvedValue(new Response(JSON.stringify({ error }), { status }));
    const result = await verifySmsMfa('123456');
    expect(result.ok).toBe(false);
    expect(result.message).toContain(message);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('only accepts explicit server success and attaches the caller session', async () => {
    request.mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    expect(await verifySmsMfa(' 123456 ')).toEqual({ ok: true });
    expect(request.mock.calls[0][1]).toMatchObject({
      method: 'POST', headers: { Authorization: 'Bearer synthetic-token' }, body: '{"code":"123456"}',
    });
  });
  it.each([{}, { ok: false }, { ok: true, error: 'wrong_code' }])('rejects ambiguous success %j', async (body) => {
    request.mockResolvedValue(new Response(JSON.stringify(body)));
    expect((await verifySmsMfa('123456')).ok).toBe(false);
  });
  it('does not send malformed codes', async () => {
    expect((await verifySmsMfa('123')).ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
  it('does not send without a session', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    expect((await verifySmsMfa('123456')).ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
  it('handles network failure without retry or success', async () => {
    request.mockRejectedValue(new Error('offline'));
    expect((await verifySmsMfa('123456')).ok).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });
});