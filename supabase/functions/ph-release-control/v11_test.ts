import { assert, assertEquals } from 'jsr:@std/assert@1';
import { manifestPreflight, evaluateApex, evaluateReceiverEvidence } from './v11.ts';
const apex = { alix_product_id: 'Apex', slug: 'alix-apex', sync_allowed: false };
const local = { id: 'local-apex', alix_product_id: 'Apex', slug: 'alix-apex' };
const bundle = () => ({ channel: 'de', contract: '1.3', products: [apex], offline_products: [{ alix_product_id: 'other', slug: 'other', sync_allowed: false }], sync_scope: { emergency_stopped: true } });
Deno.test('manifest count mismatch fails even without a production comparison', () => {
  assert(!manifestPreflight({ counts: { ph_products: 44 } }, { ph_products: [local] }, []).passed);
});
Deno.test('manifest preflight is independent from later production changes', () => {
  assert(manifestPreflight({ counts: { ph_products: 1 } }, { ph_products: [local] }, []).passed);
});
Deno.test('Apex dry run cannot pass without receiver scope confirmation', () => {
  const r = evaluateApex(bundle(), local, 'de'); assert(!r.passed); assertEquals(r.excluded, ['other']);
});
Deno.test('COM evidence cannot satisfy DE pilot', () => { const b = bundle(); b.channel = 'com'; assert(!evaluateApex(b, local, 'de', true).passed); });
Deno.test('notstop forbids all sync_allowed products', () => {
  const b = bundle(); b.products = [{ ...apex, sync_allowed: true }]; assert(!evaluateApex(b, local, 'de', true).passed);
});
Deno.test('only slug alix-apex and matching external identity qualify', () => { assert(!evaluateApex(bundle(), { ...local, alix_product_id: 'different' }, 'de', true).passed); });
Deno.test('duplicate Apex is rejected', () => { const b = bundle(); b.products.push(apex); assert(!evaluateApex(b, local, 'de', true).passed); });
Deno.test('corrupt restore parts never qualify', () => { assert(!manifestPreflight({ counts: { ph_products: 1 } }, { ph_products: [local] }, ['part.ndjson']).passed); });
Deno.test('configured pilot slug identifies Alix Alexion AI only', () => { const ax = { alix_product_id: 'AX', slug: 'alix-alexion-ai', sync_allowed: false }; const b = bundle(); b.products = [ax, apex]; const r = evaluateApex(b, { id: 'l', alix_product_id: 'AX', slug: 'alix-alexion-ai' }, 'de', false, 'alix-alexion-ai'); assert(r.checks[0].passed); assertEquals(r.product?.slug, 'alix-alexion-ai'); });

Deno.test('receiver evidence passes only with matching signed scope, media and applied state', () => {
  const bundle = { sync_scope: { emergency_stopped: true }, products: [{ slug: 'alix-alexion-ai', alix_product_id: 'A', sync_allowed: false }] };
  const ok = evaluateReceiverEvidence({ pilot_scope: { allowed_ids: [], allowed_slugs: [], emergency_stopped: true, evaluated_at: 'x' }, media_check: [{ slug: 'alix-alexion-ai', total: 7, ok: 7, failed: [] }], applied_state: [] }, bundle, 'alix-alexion-ai', 7);
  if (!ok.every(c => c.passed)) throw new Error('expected pass');
  const none = evaluateReceiverEvidence({}, bundle, 'alix-alexion-ai', 7);
  if (none.some(c => c.passed)) throw new Error('missing evidence must fail');
  const wide = evaluateReceiverEvidence({ pilot_scope: { allowed_ids: ['B'], allowed_slugs: [], emergency_stopped: true, evaluated_at: 'x' }, media_check: [{ slug: 'alix-alexion-ai', total: 6, ok: 6, failed: [] }] }, bundle, 'alix-alexion-ai', 7);
  if (wide.some(c => c.passed)) throw new Error('wider scope / media mismatch must fail');
});

Deno.test('offline channel with zero expected files cannot pass the media check', () => {
  const bundle = { sync_scope: { emergency_stopped: true }, offline_products: [{ slug: 'alix-alexion-ai', alix_product_id: 'A', sync_allowed: false }] };
  const r = evaluateReceiverEvidence({ pilot_scope: { allowed_ids: [], allowed_slugs: [], emergency_stopped: true, evaluated_at: 'x' }, media_check: [{ slug: 'alix-alexion-ai', total: 0, ok: 0, failed: [] }], applied_state: [] }, bundle, 'alix-alexion-ai', 0);
  if (r[1].passed) throw new Error('0 of 0 files must not pass');
});
