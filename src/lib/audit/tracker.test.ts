import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: vi.fn(async () => ({ data: { session: { access_token: 'fixture-token', expires_at: 9999999999 } } })),
  refreshSession: vi.fn(),
} } }));
vi.mock('./deviceId', () => ({ collectDeviceInfo: () => ({ device_id: 'fixture-device' }) }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('schema outage retries only four times and never refreshes login or starts heartbeat', async () => {
  vi.resetModules();
  vi.useFakeTimers();
  const request = vi.fn(async () => new Response(JSON.stringify({ skipped: 'database_unavailable', retryable: true }), { status: 200 }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { auditTracker } = await import('./tracker');
  const { supabase } = await import('@/integrations/supabase/client');
  await auditTracker.start();
  await vi.advanceTimersByTimeAsync(180_000);
  expect(request).toHaveBeenCalledTimes(4);
  expect(supabase.auth.refreshSession).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});