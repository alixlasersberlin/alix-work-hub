import { PH_ACTIVE_FIELD } from './config';
import { AE_PULL_ONLY_NOTE } from './aePullOnly';
import { globalPullNote, isGlobalPullOnly } from './globalPullOnly';

export interface BulkProduct { id: string; name: string }
export interface BulkSite { code: string; name: string; is_active: boolean }
export interface BulkMapping { product_id: string; site_code: string; remote_product_id: string; verified_at: string | null }
export interface BulkResult { productId: string; product: string; site: string; state: 'accepted' | 'available' | 'error' | 'skipped'; note: string }
export interface BulkPublishPorts {
  updateProduct: (id: string, patch: Record<string, unknown>) => Promise<void>;
  updateChannel: (id: string, code: string, patch: Record<string, unknown>) => Promise<unknown>;
  pushGlobal: (id: string, channel: 'com' | 'de' | 'beautyco' | 'dubai') => Promise<void>;
}

export async function publishAllProducts(products: BulkProduct[], sites: BulkSite[], mappings: BulkMapping[], ports: BulkPublishPorts,
  onProgress: (completed: number, result: BulkResult) => void) {
  const targets = sites.filter(s => s.is_active && !['us', 'usa', 'commerce'].includes(s.code));
  let completed = 0;
  for (const product of products) {
    for (const site of targets) {
      const result: BulkResult = { productId: product.id, product: product.name, site: site.name, state: 'error', note: '' };
      const direct = site.code === 'com' || site.code === 'de' || site.code === 'dubai';
      const confirmed = !direct || mappings.some(m => m.product_id === product.id && m.site_code === site.code && !!m.verified_at && !!m.remote_product_id.trim());
      // AE without its own confirmed identity: alix-lasers.ae pulls published devices with active_dubai,
      // so enable pull visibility only; never push or claim a website receipt without a verified AE identity.
      const aePullOnly = !confirmed && site.code === 'dubai';
      if (isGlobalPullOnly(site.code)) {
        // DE/COM only pull from product-hub-api: enable locally, never push, no identity needed.
        try {
          const field = PH_ACTIVE_FIELD[site.code];
          await ports.updateProduct(product.id, { status: 'published', ...(field ? { [field]: true } : {}) });
          await ports.updateChannel(product.id, site.code, { hold: false, status: 'published', publish_state: 'published', has_pending_changes: false });
          result.state = 'available';
          result.note = `In AlixWork freigegeben · ${globalPullNote(site.code)}`;
        } catch (error) {
          result.note = error instanceof Error ? error.message : String((error as { message?: string })?.message || 'Freigabe fehlgeschlagen');
        }
      } else if (aePullOnly) {
        try {
          await ports.updateProduct(product.id, { status: 'published', active_dubai: true });
          await ports.updateChannel(product.id, site.code, { hold: false, status: 'published', publish_state: 'published', has_pending_changes: false });
          result.state = 'available';
          result.note = `In AlixWork freigegeben · ${AE_PULL_ONLY_NOTE}`;
        } catch (error) {
          result.note = error instanceof Error ? error.message : String((error as { message?: string })?.message || 'Freigabe fehlgeschlagen');
        }
      } else if (!confirmed) {
        result.state = 'skipped'; result.note = 'Keine bestätigte Gerätezuordnung – nicht übertragen';
      } else {
        let released = false;
        try {
          const field = PH_ACTIVE_FIELD[site.code];
          await ports.updateProduct(product.id, { status: 'published', ...(field ? { [field]: true } : {}) });
          await ports.updateChannel(product.id, site.code, {
            hold: false, status: 'published', publish_state: 'published', has_pending_changes: true,
          });
          released = true;
          if (site.code === 'com' || site.code === 'de' || site.code === 'beautyco' || site.code === 'dubai') {
            await ports.pushGlobal(product.id, site.code);
            result.state = 'accepted'; result.note = 'In AlixWork freigegeben · online veröffentlicht und geprüft';
          } else {
            result.state = 'available'; result.note = 'In AlixWork freigegeben · zum automatischen Abruf bereit; Online-Stand noch nicht geprüft';
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String((error as { message?: string })?.message || 'Freigabe fehlgeschlagen');
          result.note = released ? `In AlixWork freigegeben; Übertragung nicht bestätigt: ${message}` : message;
        }
      }
      onProgress(++completed, result);
    }
  }
}