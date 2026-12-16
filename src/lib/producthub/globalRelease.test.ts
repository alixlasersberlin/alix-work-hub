import { beforeEach, expect, it, vi } from 'vitest';
const invoke = vi.hoisted(() => vi.fn());
const channelRead = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke }, from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: channelRead }) }) }) }) } }));
const touch = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ phUpdateProduct: touch }));
import { pushGlobalProduct } from './globalRelease';
beforeEach(() => { touch.mockReset(); touch.mockResolvedValue(undefined); invoke.mockReset(); channelRead.mockReset(); channelRead.mockResolvedValue({ data: { remote_snapshot: {} }, error: null }); });

it('shows missing mapping as a caught failed release without retry or successful publication', async () => {
  invoke.mockResolvedValue({ data: { ok: false, online: false, offline: false, error: 'Bestätigte GLOBAL-Gerätezuordnung fehlt' }, error: null });
  await expect(pushGlobalProduct('device', 'com')).rejects.toThrow('Bestätigte GLOBAL-Gerätezuordnung fehlt');
  expect(invoke).toHaveBeenCalledOnce();
});

it('Beauty uses its own channel and accepts only its confirmed online response', async () => {
  invoke.mockResolvedValue({ data: { ok: true, online: true, state: 'online', dry_run: false, channel: 'beautyco', publication_id: 'beauty-id', version: 'exact-version' }, error: null });
  const receipt = await pushGlobalProduct('device', 'beautyco');
  expect(invoke).toHaveBeenCalledWith('ph-global-publish-device', { body: { product_id: 'device', channel: 'beautyco', dry_run: false } });
  expect(receipt.publish_id).toBe('beauty-id');
  expect(receipt.source_version).toBe('exact-version');
});
it('Beauty validation or a different channel never counts as online publication', async () => {
  invoke.mockResolvedValue({ data: { ok: true, online: false, state: 'validated', dry_run: true, channel: 'beautyco' }, error: null });
  await expect(pushGlobalProduct('device', 'beautyco')).rejects.toThrow();
  invoke.mockResolvedValue({ data: { ok: true, online: true, state: 'online', dry_run: false, channel: 'de' }, error: null });
  await expect(pushGlobalProduct('device', 'beautyco')).rejects.toThrow();
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('explicit AE activation reactivates only a confirmed AE shutdown, then publishes after ONLINE', async () => {
  channelRead.mockResolvedValue({ data: { remote_snapshot: { ae_direct: { ok: true, offline: true, status: 'OFFLINE', channel: 'dubai' } } }, error: null });
  invoke.mockResolvedValue({ data: { ok: true, online: true, status: 'ONLINE', channel: 'dubai' }, error: null });
  await pushGlobalProduct('device', 'dubai');
  expect(invoke.mock.calls.map(c => c[1].body)).toEqual([
    { product_id: 'device', channel: 'dubai', dry_run: false, action: 'reactivate' },
    { product_id: 'device', channel: 'dubai', dry_run: false },
  ]);
});
it('uncertain AE reactivation or pending reservation never proceeds to publish or retries', async () => {
  channelRead.mockResolvedValue({ data: { remote_snapshot: { ae_direct: { ok: true, offline: true, status: 'OFFLINE', channel: 'dubai' } } }, error: null });
  invoke.mockResolvedValue({ data: { ok: false, online: false, error: 'Transport unklar' }, error: null });
  await expect(pushGlobalProduct('device', 'dubai')).rejects.toThrow('Transport unklar');
  expect(invoke).toHaveBeenCalledOnce();
  invoke.mockClear();
  channelRead.mockResolvedValue({ data: { remote_snapshot: { ae_pending: {} } }, error: null });
  await expect(pushGlobalProduct('device', 'dubai')).rejects.toThrow('kein Neuversand');
  expect(invoke).not.toHaveBeenCalled();
});
const beautyStale = { data: { ok: false, online: false, error: 'Beauty-Veröffentlichung nicht nachgewiesen: … (STALE_CHANNEL_VERSION)', details: { ok: false, online: false, error: 'STALE_CHANNEL_VERSION' } }, error: null };
const beautyOnline = { data: { ok: true, online: true, state: 'online', dry_run: false, channel: 'beautyco', publication_id: 'beauty-id', version: 'new-version' }, error: null };
it('Beauty: ein bereits vermerkter Stand erzeugt automatisch einen neuen Stand und sendet genau einmal erneut', async () => {
  invoke.mockResolvedValueOnce(beautyStale).mockResolvedValueOnce(beautyOnline);
  const receipt = await pushGlobalProduct('device', 'beautyco');
  expect(touch).toHaveBeenCalledExactlyOnceWith('device', {});
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(receipt.source_version).toBe('new-version');
});
it('Beauty: bleibt die Ablehnung bestehen, wird nicht weiter wiederholt', async () => {
  invoke.mockResolvedValue(beautyStale);
  await expect(pushGlobalProduct('device', 'beautyco')).rejects.toThrow('STALE_CHANNEL_VERSION');
  expect(touch).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledTimes(2);
});
it('Beauty: andere Ablehnungen, Probeläufe und andere Webseiten erzeugen keinen neuen Stand', async () => {
  invoke.mockResolvedValue({ data: { ok: false, online: false, error: 'abgelehnt', details: { error: 'DEVICE_NOT_ALLOWED' } }, error: null });
  await expect(pushGlobalProduct('device', 'beautyco')).rejects.toThrow('abgelehnt');
  invoke.mockResolvedValue(beautyStale);
  await expect(pushGlobalProduct('device', 'beautyco', true)).rejects.toThrow();
  await expect(pushGlobalProduct('device', 'com')).rejects.toThrow();
  expect(touch).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledTimes(3);
});
