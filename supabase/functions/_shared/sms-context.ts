import { OPERATIONAL_INVOICE_TABLES } from './invoice-duplicates.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { isUuid } from './security-core.ts';
import { tenantForSource } from './parent-tenant.ts';
type Tenant = { id: string; code?: string | null; zoho_source_system: string | null };
export type SmsContext = { customerId: string; recordId: string; recordNumber: string; storedPhones: unknown[] };
/** Reads use the caller's RLS client; explicit source checks remain mandatory. */
export async function resolveSmsContext(client: SupabaseClient, tenants: Tenant[], kind: string, id: string): Promise<SmsContext | null> {
  let customerId: string | null = null;
  let source: string | null = null;
  let targetTenant: Tenant | null = null;
  let number = id;
  let extraPhone: unknown;
  if (kind === 'invoice') {
    let invoice: Record<string, unknown> | null = null;
    for (const table of OPERATIONAL_INVOICE_TABLES) { // registrierte Dubletten erhalten keine Mahn-SMS
      const { data, error } = await client.from(table).select('id,customer_id,source_system,tenant_id,invoice_number').eq('id',id).maybeSingle();
      if (error) return null;
      if (data) { invoice = data; break; }
    }
    if (!invoice) return null;
    const tenant = tenantForSource(tenants, String(invoice.source_system ?? ''));
    if (!tenant || (invoice.tenant_id && invoice.tenant_id !== tenant.id)) return null;
    customerId = String(invoice.customer_id ?? ''); targetTenant = tenant; source = tenant.zoho_source_system; number = String(invoice.invoice_number ?? id);
  } else if (kind === 'deposit') {
    const { data: deposit, error } = await client.from('finance_deposits').select('id,customer_id,order_id,tenant_id,invoice_number,deposit_number').eq('id',id).maybeSingle();
    if (error || !deposit) return null;
    customerId = deposit.customer_id;
    if (!customerId && deposit.order_id) {
      // Fallback wie früher im Dialog: Kunde über den (für den Aufrufer lesbaren) Auftrag.
      const { data: order, error: orderError } = await client.from('orders').select('customer_id').eq('id',deposit.order_id).maybeSingle();
      if (orderError) return null;
      customerId = order?.customer_id ?? null;
    } targetTenant = tenants.find(t => t.id === deposit.tenant_id) ?? null;
    source = targetTenant?.zoho_source_system ?? null;
    number = deposit.invoice_number ?? deposit.deposit_number ?? id;
  } else if (kind === 'device_lock') {
    const { data: lock, error } = await client.from('device_locks').select('id,invoice_id,customer_id,customer_number,invoice_number').eq('id',id).maybeSingle();
    if (error || !lock) return null;
    // A stored invoice link remains authoritative: never bypass an inaccessible invoice.
    if (lock.invoice_id) {
      const context = await resolveSmsContext(client,tenants,'invoice',lock.invoice_id);
      return context ? {...context,recordId:id} : null;
    }
    // Imported locks may have no invoice link but already store the exact internal customer ID.
    // Both reads use caller RLS; the customer's own source must belong to an assigned tenant.
    if (!lock.customer_id && !lock.customer_number && lock.invoice_number) {
      // Legacy imports can store only the invoice number. Resolve exact caller-readable
      // invoices, allowing mirrored rows only when they identify the same customer/company.
      let found: SmsContext | null = null;
      let foundTenant: string | null = null;
      for (const table of OPERATIONAL_INVOICE_TABLES) { // registrierte Dubletten erhalten keine Mahn-SMS
        const { data: invoices, error: lookupError } = await client.from(table)
          .select('id,source_system,tenant_id').eq('invoice_number',lock.invoice_number).limit(3);
        if (lookupError || (invoices?.length ?? 0) >= 3) return null;
        for (const invoice of invoices ?? []) {
          const tenant = tenantForSource(tenants, invoice.source_system);
          if (!tenant || (invoice.tenant_id && invoice.tenant_id !== tenant.id)) return null;
          const candidate = await resolveSmsContext(client,tenants,'invoice',invoice.id);
          if (!candidate || (found && (found.customerId !== candidate.customerId || foundTenant !== tenant.id))) return null;
          found = candidate;
          foundTenant = tenant.id;
        }
      }
      return found ? {...found,recordId:id} : null;
    }
    if (!isUuid(lock.customer_id ?? '')) return null;
    const { data: customer, error: customerError } = await client.from('customers')
      .select('id,phone,source_system,external_customer_id').eq('id',lock.customer_id).maybeSingle();
    if (customerError || !customer || !tenantForSource(tenants, customer.source_system)) return null;
    if (lock.customer_number && customer.external_customer_id && String(lock.customer_number) !== String(customer.external_customer_id)) return null;
    return {customerId:customer.id,recordId:id,recordNumber:lock.invoice_number ?? id,storedPhones:[customer.phone]};
  } else if (kind === 'prenotification') {
    const { data: notice, error } = await client.from('rp_prenotifications').select('id,item_id,invoice_id,customer_id').eq('id',id).maybeSingle();
    if (error || !notice) return null;
    const invoice = await resolveSmsContext(client,tenants,'invoice',notice.invoice_id);
    if (!invoice || invoice.customerId !== notice.customer_id) return null;
    const { data: item, error: itemError } = await client.from('rp_billing_run_items').select('id,plan_id,customer_id').eq('id',notice.item_id).maybeSingle();
    if (itemError || !item || item.customer_id !== notice.customer_id) return null;
    const { data: plan, error: planError } = await client.from('rp_payment_plans').select('id,customer_id,phone').eq('id',item.plan_id).maybeSingle();
    if (planError || !plan || plan.customer_id !== notice.customer_id) return null;
    extraPhone = plan.phone;
    return {...invoice,recordId:id,storedPhones:[...invoice.storedPhones,extraPhone]};
  } else return null;
  if (!customerId || !targetTenant) return null;
  if (isUuid(customerId)) {
    const { data: customer, error } = await client.from('customers').select('id,phone,source_system').eq('id', customerId).maybeSingle();
    if (error || !customer || tenantForSource(tenants, customer.source_system)?.id !== targetTenant.id) return null;
    return {customerId:customer.id,recordId:id,recordNumber:number,storedPhones:[customer.phone]};
  }
  if (!source) return null;
  // Zoho invoice identities map only through the source-scoped external customer ID.
  const { data: customer, error } = await client.from('customers').select('id,phone,source_system').eq('source_system',source).eq('external_customer_id',customerId).maybeSingle();
  if (error || !customer || customer.source_system !== source) return null;
  return {customerId:customer.id,recordId:id,recordNumber:number,storedPhones:[customer.phone]};
}