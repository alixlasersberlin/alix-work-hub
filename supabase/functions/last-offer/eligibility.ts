// Shared by the browser list and protected command handler. Never infer identity from names.
export const EXISTING_ORDER = 'Der Kunde besitzt bereits einen Auftrag im System – kein Sonderangebot möglich';
export const UNKNOWN_CUSTOMER = 'Ohne verknüpften Kunden kann ein bestehender Auftrag nicht sicher ausgeschlossen werden';

export async function customersWithOrders(db: any, customerIds: (string | null | undefined)[]): Promise<Set<string>> {
  const ids = [...new Set(customerIds.filter((id): id is string => Boolean(id)))];
  const blocked = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    for (let from = 0; ; from += 500) {
      const { data, error } = await db.from('orders').select('id,customer_id')
        .in('customer_id', ids.slice(i, i + 100)).order('id').range(from, from + 499);
      if (error || !data) throw new Error('Bestehende Aufträge konnten nicht sicher geprüft werden');
      for (const row of data) blocked.add(row.customer_id);
      if (data.length < 500) break;
    }
  }
  return blocked;
}

export function orderProblem(customerId: string | null | undefined, blocked: Set<string>): string | null {
  if (!customerId) return UNKNOWN_CUSTOMER;
  return blocked.has(customerId) ? EXISTING_ORDER : null;
}