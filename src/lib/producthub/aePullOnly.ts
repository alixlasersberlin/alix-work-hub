import { supabase } from '@/integrations/supabase/client';

export interface IdentityMapping { product_id: string; site_code: string; remote_product_id: string | null; verified_at: string | null }

export const AE_PULL_ONLY_NOTE = 'alix-lasers.ae zeigt das Gerät über den automatischen Abruf; ohne AE-Gerätekennung kein Veröffentlichungsnachweis';

/** AE (dubai) without its own verified identity is shown via pull only and must never be pushed. */
export function isAePullOnly(code: string, productId: string, mappings: IdentityMapping[]): boolean {
  if (code !== 'dubai') return false;
  return !mappings.some(m => m.product_id === productId && m.site_code === 'dubai' && !!m.verified_at && !!m.remote_product_id?.trim());
}

export async function loadAePullOnly(productId: string): Promise<boolean> {
  const { data, error } = await supabase.from('ph_lang_sync_map').select('product_id,site_code,remote_product_id,verified_at')
    .eq('product_id', productId).eq('site_code', 'dubai');
  if (error) throw error;
  return isAePullOnly('dubai', productId, (data || []) as IdentityMapping[]);
}
