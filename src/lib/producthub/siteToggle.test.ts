import { expect, it, vi } from 'vitest';
import { toggleProductSite } from './siteToggle';

const product = { id: 'article-a', name: 'Artikel A' };
function ports() {
  return { updateProduct: vi.fn(async () => {}), updateChannel: vi.fn(async () => {}), pushGlobal: vi.fn(async () => {}) };
}
it('DE deaktivieren schreibt nur DE und nutzt genau einen automatischen Abschaltpfad', async () => {
  const p = ports();
  await toggleProductSite(product, { code: 'de', name: 'DE', is_active: true }, false, undefined, [], p);
  expect(p.updateProduct).toHaveBeenCalledExactlyOnceWith('article-a', { active_de: false });
  expect(p.updateChannel).toHaveBeenCalledExactlyOnceWith('article-a', 'de', { has_pending_changes: true });
  expect(p.pushGlobal).not.toHaveBeenCalled();
});
it('AE deaktivieren uses only its product-write shutdown hook, not a duplicate withholding send', async () => {
  const p = ports();
  await toggleProductSite(product, { code: 'dubai', name: 'AE', is_active: true }, false, undefined, [], p);
  expect(p.updateProduct).toHaveBeenCalledExactlyOnceWith('article-a', { active_dubai: false });
  expect(p.updateChannel).toHaveBeenCalledExactlyOnceWith('article-a', 'dubai', { has_pending_changes: true });
});
it('DE aktivieren schaltet nur lokal frei; DE holt das Gerät selbst ab, ohne Versand', async () => {
  const p = ports();
  await toggleProductSite(product, { code: 'de', name: 'DE', is_active: true }, true, undefined, [], p);
  expect(p.updateProduct).toHaveBeenCalledExactlyOnceWith('article-a', { status: 'published', active_de: true });
  expect(p.pushGlobal).not.toHaveBeenCalled();
});
it('Beauty-Abschaltung bleibt gesperrt, alte COM-Versandsperre nicht', async () => {
  const p = ports();
  await expect(toggleProductSite(product, { code: 'beautyco', name: 'Beauty', is_active: true }, true,
    { remote_snapshot: { beauty_offline: { state: 'OFFLINE' } } }, [], p)).rejects.toThrow('Reaktivierungsvertrag');
  expect(p.updateProduct).not.toHaveBeenCalled();
  expect(p.updateChannel).not.toHaveBeenCalled();
  await toggleProductSite(product, { code: 'com', name: 'COM', is_active: true }, true, { remote_snapshot: { global_offline: { status: 'OFFLINE' } } }, [], p);
  expect(p.updateProduct).toHaveBeenCalledExactlyOnceWith('article-a', { status: 'published', active_com: true });
});
it('US bleibt bei Aktivierung und Deaktivierung unverändert', async () => {
  const p = ports();
  for (const code of ['us', 'usa']) for (const active of [true, false]) {
    await expect(toggleProductSite(product, { code, name: code, is_active: true }, active, undefined, [], p)).rejects.toThrow('US');
  }
  expect(p.updateProduct).not.toHaveBeenCalled();
  expect(p.updateChannel).not.toHaveBeenCalled();
});
