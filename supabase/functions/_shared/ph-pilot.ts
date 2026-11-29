// Single source for the Product Hub pilot device used by Release Control and the read API.
// Must match the slug enforced by ph2_record_release_proof / ph2_require_release_matrix.
export const PH_PILOT_SLUG = 'alix-alexion-ai';

type Row = { url?: string | null; channels?: string[] | null };
/** Same channel rule as the bundle: empty list = all channels; entries without a file URL cannot be checked. */
export function pilotAssetsFor<T extends Row>(rows: T[], channel: string): T[] {
  return rows.filter((r) => !!r.url && ((r.channels ?? []).length === 0 || (r.channels ?? []).includes(channel)));
}

/**
 * Read-only media/document references of the pilot device for a DE/COM verification check.
 * Independent of channel activation, so a receiver can verify files before the device is online there.
 * Never returns texts, prices or other product content.
 */
export async function loadPilotAssets(sb: any, channel: 'de' | 'com') {
  const { data: p, error } = await sb.from('ph_products').select('id,alix_product_id,slug,status').eq('slug', PH_PILOT_SLUG).maybeSingle();
  if (error) throw new Error('pilot_lookup_failed');
  if (!p || p.status !== 'published') return null;
  const [m, d] = await Promise.all([
    sb.from('ph_media').select('url,kind,media_type,title,alt_text,channels,sort_order,is_primary').eq('product_id', p.id).order('sort_order'),
    sb.from('ph_documents').select('title,doc_type,language,version,url,channels').eq('product_id', p.id).eq('visibility', 'website'),
  ]);
  if (m.error || d.error) throw new Error('pilot_assets_failed');
  const media = pilotAssetsFor(m.data ?? [], channel);
  const documents = pilotAssetsFor(d.data ?? [], channel);
  return { purpose: 'pilot_media_check', apply: false, channel, slug: p.slug, alix_product_id: p.alix_product_id,
    local_product_id: p.id, total: media.length + documents.length, media, documents };
}
