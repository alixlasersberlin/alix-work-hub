import { assertEquals, assert } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { loadReviewOrder } from './order.ts'

function fixture(source = 'shopify:0213c2-4.myshopify.com', code = 'DE', failure = false, missing = false) {
  const reads: string[] = []
  const client = { from(table: string) {
    const query: any = {
      select(columns: string) { reads.push(`${table}:${columns}`); assert(!columns.split(',').map(s => s.trim()).includes('tenant_id')); return query },
      eq() { return query }, in(_field: string, ids: string[]) { assertEquals(ids, ['allowed']); return query },
      maybeSingle() { return Promise.resolve({ data: missing ? null : { id: 'order', source_system: source }, error: failure ? { code: 'PGRST002' } : null }) },
      then(resolve: any) { return Promise.resolve({ data: [{ id: 'allowed', code, zoho_source_system: code === 'AT' ? 'zoho_eu_2' : 'zoho_eu_1' }], error: null }).then(resolve) },
    }
    return query
  } }
  return { client, reads }
}

Deno.test('Shopify-Auftrag wird über vorhandene Felder gelesen und DE zugeordnet', async () => {
  const f = fixture()
  const result = await loadReviewOrder(f.client, 'order', false, ['allowed'])
  assert('order' in result)
  assertEquals(f.reads.length, 2)
})
Deno.test('Zoho-Auftrag bleibt seinem genauen Mandanten zugeordnet', async () => {
  assert('order' in await loadReviewOrder(fixture('zoho_eu_2', 'AT').client, 'order', false, ['allowed']))
  assert('error' in await loadReviewOrder(fixture('zoho_eu_2').client, 'order', false, ['allowed']))
})
Deno.test('Shopify-Auftrag ist für AT-only nicht zugänglich', async () => {
  assert('error' in await loadReviewOrder(fixture(undefined, 'AT').client, 'order', false, ['allowed']))
})
Deno.test('Datenbankfehler ist kein fehlender Auftrag', async () => {
  const result = await loadReviewOrder(fixture(undefined, undefined, true).client, 'order', false, ['allowed'])
  assertEquals(result.error, 'Auftrag konnte nicht geladen werden. Es wurde keine Einladung versendet.')
})
Deno.test('Fehlender Auftrag wird ohne weitere Lese- oder Versandaktion beendet', async () => {
  const f = fixture(undefined, undefined, false, true)
  assert('error' in await loadReviewOrder(f.client, 'order', false, ['allowed']))
  assertEquals(f.reads.length, 1)
})