export type CallerTenant = { id: string; code?: string | null; zoho_source_system?: string | null };

/**
 * Company a record's source_system belongs to, limited to the caller's own companies.
 * Mirrors SQL source_to_tenant_code: Zoho sources need their exact company; records created
 * inside AlixWork (internal, manual, alixsmart, pdf_import, shopify:…) belong to Germany (DE).
 */
export function tenantForSource<T extends CallerTenant>(tenants: T[], source: string | null | undefined): T | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  const exact = tenants.find((t) => !!t.zoho_source_system && t.zoho_source_system === source);
  if (exact) return exact;
  if (source.startsWith('zoho_')) return null;
  return tenants.find((t) => t.code === 'DE') ?? null;
}
