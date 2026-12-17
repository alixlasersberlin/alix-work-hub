import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { COMMERCE_PAGE_SIZE, COMMERCE_READS, loadCommerceData, readAllPages } from './commerceRead';

/** Nur lesender Testclient: jede andere Operation als select/eq/order/range schlägt fehl. */
function readOnlyClient(tables: Record<string, any[]>) {
  const calls: { table: string; columns: string; eq?: [string, string]; after?: string; limit: number }[] = [];
  const forbidden = ['insert', 'update', 'upsert', 'delete', 'rpc'];
  const client: any = {
    from(table: string) {
      const call: any = { table };
      const q: any = {
        select(columns: string) { call.columns = columns; return q; },
        eq(col: string, val: string) { call.eq = [col, val]; return q; },
        order() { return q; },
        gt(_col: string, val: string) { call.after = val; return q; },
        limit(n: number) {
          call.limit = n; calls.push(call);
          let rows = [...(tables[table] ?? [])].sort((x, y) => String(x.id).localeCompare(String(y.id)));
          if (call.eq) rows = rows.filter(r => r[call.eq[0]] === call.eq[1]);
          if (call.after) rows = rows.filter(r => String(r.id) > call.after);
          return Promise.resolve({ data: rows.slice(0, n), error: null });
        },
      };
      for (const name of forbidden) q[name] = () => { throw new Error(`Schreibzugriff ${name} auf ${table}`); };
      return q;
    },
  };
  for (const name of ['rpc', 'functions', 'storage']) Object.defineProperty(client, name, { get() { throw new Error(`Unerlaubter Zugriff ${name}`); } });
  return { client, calls };
}
const many = (n: number, extra: (i: number) => object = () => ({})) => Array.from({ length: n }, (_, i) => ({ id: `id-${String(i).padStart(5, '0')}`, ...extra(i) }));

describe('ALIX Commerce Lesezugriff', () => {
  it('liest 648 und mehr Produkte vollständig über mehrere Seiten', async () => {
    const { client, calls } = readOnlyClient({ ph_products: many(1648) });
    const rows = await readAllPages<any>(client, 'ph_products', 'id');
    expect(rows).toHaveLength(1648);
    expect(new Set(rows.map(r => r.id)).size).toBe(1648);
    expect(calls.map(c => c.after)).toEqual([undefined, 'id-00499', 'id-00999', 'id-01499']);
    expect(calls.every(c => c.limit === COMMERCE_PAGE_SIZE)).toBe(true);
  });
  it('fragt bei genau voller letzter Seite noch einmal nach und endet leer', async () => {
    const { client, calls } = readOnlyClient({ ph_products: many(COMMERCE_PAGE_SIZE) });
    expect(await readAllPages<any>(client, 'ph_products', 'id')).toHaveLength(COMMERCE_PAGE_SIZE);
    expect(calls).toHaveLength(2);
  });
  it('lädt nur die fünf Product-Hub-Tabellen, den Commerce-Kanal und keine Roh- oder Notizspalten', async () => {
    const { client, calls } = readOnlyClient({
      ph_products: many(648),
      ph_product_channels: [...many(604, i => ({ product_id: `id-${i}`, channel_code: 'commerce' })), ...many(40, () => ({ channel_code: 'de' }))],
      ph_compliance: [], ph_variants: many(607), ph_media: many(3394),
    });
    const data = await loadCommerceData(client);
    expect([data.products.length, data.channels.length, data.compliance.length, data.variants.length, data.media.length]).toEqual([648, 604, 0, 607, 3394]);
    expect([...new Set(calls.map(c => c.table))].sort()).toEqual(['ph_compliance', 'ph_media', 'ph_product_channels', 'ph_products', 'ph_variants']);
    expect(calls.filter(c => c.table === 'ph_product_channels').every(c => c.eq?.[0] === 'channel_code' && c.eq?.[1] === 'commerce')).toBe(true);
    for (const spec of Object.values(COMMERCE_READS)) {
      expect(spec.columns).not.toContain('*');
      expect(spec.columns).not.toMatch(/notes|raw|content|remote_snapshot|created_by|approved_by|comment/);
    }
  });
  it('meldet Lesefehler statt Teilzahlen', async () => {
    const client: any = { from: () => ({ select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: 'nicht erreichbar' } }) }) }) }) };
    await expect(readAllPages(client, 'ph_products', 'id')).rejects.toThrow('nicht erreichbar');
  });
  it('nennt eine Zeitüberschreitung verständlich statt mit der Datenbankmeldung', async () => {
    const client: any = { from: () => ({ select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }) }) }) };
    await expect(readAllPages(client, 'ph_products', 'id')).rejects.toThrow('nicht rechtzeitig');
  });
  it('enthält außerhalb des Schalters keine Schreib-, Funktions- oder Freigabeaufrufe', () => {
    for (const file of ['src/lib/producthub/commerceRead.ts', 'src/lib/producthub/commerceReadiness.ts', 'src/components/producthub/CommerceCockpit.tsx', 'src/pages/ProductHub/Commerce.tsx']) {
      const source = readFileSync(file, 'utf8').replace(/next\.delete\(/g, ''); // URL-Parameter, kein Datenzugriff
      expect(source, file).not.toMatch(/\.(insert|update|upsert|delete|rpc|invoke)\s*\(|useMutation|ph2_|webRelease|bulkPublish|globalRelease/);
    }
  });
});
