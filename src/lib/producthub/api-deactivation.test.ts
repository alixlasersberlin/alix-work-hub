import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), upsert: vi.fn(), update: vi.fn(), before: { id: 'device', active_com: true, active_de: true, active_dubai: true }, success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
  functions: { invoke: mocks.invoke },
  from: () => ({ upsert: mocks.upsert, update: (patch: unknown) => { mocks.update(patch); return { eq: async () => ({ error: null }) }; }, select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mocks.before, error: null }) }) }) }),
} }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, warning: mocks.warning, info: mocks.info } }));
import { phUpdateProduct, phUpsertChannel, phSendDeactivation } from './api';

describe('gespeicherte Deaktivierung und automatischer Versand', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.upsert.mockResolvedValue({ error: null }); mocks.invoke.mockResolvedValue({ data: { ok: true, offline: true, status: 'OFFLINE' }, error: null }); });
  it('AE-Abwahl speichert zuerst und sendet genau einmal an dubai', async () => {
    await phUpdateProduct('device', { active_dubai: false });
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({ active_dubai: false, updated_by: 'actor' });
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('ph-global-publish-device', { body: { product_id: 'device', channel: 'dubai', action: 'deactivate' } });
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(mocks.invoke.mock.invocationCallOrder[0]);
  });
  it('COM-Abwahl wird nur lokal gespeichert; alix-lasers.com entfernt das Gerät selbst beim Abruf', async () => {
    const result = await phSendDeactivation('device', 'com');
    await phUpdateProduct('device', { active_com: false });
    expect(mocks.update).toHaveBeenCalledWith({ active_com: false, updated_by: 'actor' });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(result.offline).toBe(false);
    expect(mocks.info).toHaveBeenCalled();
  });
  it('DE-Zurückhalten sendet keinen Abschaltauftrag mehr', async () => {
    const result = await phUpsertChannel('device', 'de', { hold: true });
    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(result?.offline).toBe(false);
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it('AT und US erhalten niemals den COM/DE-Abschaltauftrag', async () => {
    await phUpsertChannel('device', 'at', { hold: true });
    await phUpsertChannel('device', 'usa', { hold: true });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('Beauty-Zurückhalten verwendet beautyco und den eigenen OFFLINE-Antwortvertrag', async () => {
    mocks.invoke.mockResolvedValue({ data: { ok: true, offline: true, state: 'OFFLINE' }, error: null });
    expect((await phUpsertChannel('device', 'beautyco', { hold: true }))?.offline).toBe(true);
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('ph-global-publish-device', { body: { product_id: 'device', channel: 'beautyco', action: 'deactivate' } });
  });
});