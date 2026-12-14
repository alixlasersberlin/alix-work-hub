/**
 * ALIX Commerce – ausschließlich lesender, seitenweiser Abruf für das Freigabe-Cockpit.
 * Es werden nur benannte Spalten der Product-Hub-Tabellen gelesen; keine Archiv-, Roh- oder Personendaten.
 */
import { COMMERCE_CHANNEL, type CommerceData } from './commerceReadiness';

export const COMMERCE_PAGE_SIZE = 500;
const MAX_PAGES = 400;

export const COMMERCE_READS = {
  products: { table: 'ph_products', columns: 'id,name,sku,status,product_group,categories,source_product_id,price_public,updated_at,de_price:price_countries->de' },
  channels: { table: 'ph_product_channels', columns: 'id,product_id,status,publish_state,hold,updated_at', eq: ['channel_code', COMMERCE_CHANNEL] as [string, string] },
  compliance: { table: 'ph_compliance', columns: 'id,product_id,approval_status' },
  variants: { table: 'ph_variants', columns: 'id,product_id,sku,price_net,active' },
  media: { table: 'ph_media', columns: 'id,product_id,source_ref' },
} as const;

type ReadClient = { from: (table: string) => any };

export async function readAllPages<T>(client: ReadClient, table: string, columns: string, eq?: readonly [string, string], pageSize = COMMERCE_PAGE_SIZE): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let query = client.from(table).select(columns);
    if (eq) query = query.eq(eq[0], eq[1]);
    const { data, error } = await query.order('id', { ascending: true }).range(page * pageSize, page * pageSize + pageSize - 1);
    if (error) throw new Error(error.message || `Lesen von ${table} fehlgeschlagen`);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < pageSize) return rows;
  }
  throw new Error(`${table}: Seitenlimit erreicht, Daten unvollständig`);
}

export async function loadCommerceData(client: ReadClient): Promise<CommerceData> {
  const read = (key: keyof typeof COMMERCE_READS) => {
    const spec = COMMERCE_READS[key] as { table: string; columns: string; eq?: readonly [string, string] };
    return readAllPages<any>(client, spec.table, spec.columns, spec.eq);
  };
  const [products, channels, compliance, variants, media] = await Promise.all([read('products'), read('channels'), read('compliance'), read('variants'), read('media')]);
  return { products, channels, compliance, variants, media };
}
