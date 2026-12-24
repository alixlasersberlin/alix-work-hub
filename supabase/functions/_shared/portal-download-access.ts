/** Short capability lifetime; an already issued Storage URL cannot be revoked individually. */
export const DOCUMENT_URL_SECONDS = 60;
export function grantUrlSeconds(expiresAt: unknown, now = Date.now()): number {
  if (expiresAt == null) return DOCUMENT_URL_SECONDS;
  if (typeof expiresAt !== 'string') return 0;
  const remaining = (Date.parse(expiresAt) - now) / 1000;
  return Number.isFinite(remaining) ? Math.max(0, Math.min(DOCUMENT_URL_SECONDS, Math.floor(remaining))) : 0;
}
export async function activePortalBinding(admin: any, userId: string) {
  const { data, error } = await admin.from('customer_portal_users').select('customer_id,status').eq('user_id', userId).maybeSingle();
  return !error && data?.status === 'active' && data.customer_id ? data : null;
}
/** Recheck the live portal binding immediately before issuing a file capability. */
export async function portalSignedUrl(admin: any, userId: string, customerId: string, bucket: string, path: string, options?: any, shareId?: string) {
  const binding = await activePortalBinding(admin, userId);
  if (!binding || binding.customer_id !== customerId) return { data: null, error: { message: 'portal_access_revoked' } };
  let seconds = DOCUMENT_URL_SECONDS;
  if (shareId) {
    const { data: share, error } = await admin.from('alixdocs_portal_shares').select('customer_id,revoked_at,expires_at').eq('id', shareId).maybeSingle();
    seconds = grantUrlSeconds(share?.expires_at);
    if (error || !share || share.customer_id !== customerId || share.revoked_at || seconds < 1) return { data: null, error: { message: 'share_access_revoked' } };
  }
  return admin.storage.from(bucket).createSignedUrl(path, seconds, options);
}
