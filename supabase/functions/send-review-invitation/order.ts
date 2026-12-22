import { tenantForSource } from '../_shared/parent-tenant.ts'

// Keep the read caller-scoped; orders has no tenant_id column.
export async function loadReviewOrder(client: any, orderId: string, machine: boolean, tenantIds: string[]) {
  const { data: order, error } = await client.from('orders')
    .select('id, order_number, customer_id, order_status, source_system')
    .eq('id', orderId).maybeSingle()
  if (error) return { error: 'Auftrag konnte nicht geladen werden. Es wurde keine Einladung versendet.' }
  if (!order) return { error: 'Auftrag nicht gefunden oder nicht zugänglich. Es wurde keine Einladung versendet.' }
  if (!machine) {
    const { data: tenants, error: tenantError } = await client.from('tenants')
      .select('id, code, zoho_source_system').eq('is_active', true).in('id', tenantIds)
    if (tenantError || !tenantForSource(tenants ?? [], order.source_system)) {
      return { error: 'Auftrag nicht zugänglich. Es wurde keine Einladung versendet.' }
    }
  }
  return { order }
}