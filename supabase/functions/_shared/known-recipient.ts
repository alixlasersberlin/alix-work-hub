import { activeMessageAccount } from './message-access.ts';
import { smsPhone } from './sms-policy.ts';
import { tenantForSource } from './parent-tenant.ts';
export async function knownEmailRecipient(client: any, address: unknown, tenants: any[]): Promise<boolean> {
  if (typeof address !== 'string' || address.trim().length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address.trim())) return false;
  const email = address.trim().toLowerCase();
  // Literal case-insensitive lookup: '%' and '_' in an email must not become wildcards.
  const pattern = email.replace(/[\\%_]/g, '\\$&');
  const matches = (row: any) => typeof row.email === 'string' && row.email.trim().toLowerCase() === email;
  const {data:customers,error:ce} = await client.from('customers').select('id,email,source_system').ilike('email',pattern).limit(20);
  if (!ce && (customers ?? []).some((c: any) => matches(c) && tenantForSource(tenants,c.source_system))) return true;
  const {data:staff,error:se} = await client.from('user_profiles').select('id,email,is_active,account_status,invitation_status,password_reset_required').ilike('email',pattern).limit(20);
  if (se) return false;
  for (const p of staff ?? []) {
    if (!matches(p) || !activeMessageAccount(p)) continue;
    const {data:members,error} = await client.from('user_tenant_access').select('tenant_id').eq('user_id',p.id).in('tenant_id',tenants.map(t => t.id)).limit(1);
    if (!error && members?.length) return true;
  }
  return false;
}
export async function knownPhoneRecipient(client: any, requested: unknown, userId: string, tenants: any[]): Promise<boolean> {
  const to = smsPhone(requested);
  if (!to) return false;
  const {data:p,error:pe} = await client.from('user_profiles').select('phone_number').eq('id',userId).maybeSingle();
  if (!pe && smsPhone(p?.phone_number) === to) return true;
  const {data:customers,error} = await client.from('customers').select('phone,source_system').in('phone',[String(requested),to]).limit(20);
  return !error && (customers ?? []).some((c: any) => smsPhone(c.phone) === to && tenantForSource(tenants,c.source_system));
}
