// Archived mail may only be attached to records the caller can read.
const PARENTS = { customer_id: "customers", order_id: "orders", ticket_id: "tickets", repair_id: "repair_orders" } as const;
export type ParentIds = Partial<Record<keyof typeof PARENTS, string | null>>;

/** Returns the first parent reference the caller cannot read, or null. */
export async function inaccessibleParent(client: any, ids: ParentIds): Promise<string | null> {
  for (const [key, table] of Object.entries(PARENTS)) {
    const id = ids[key as keyof typeof PARENTS];
    if (!id) continue;
    const { data, error } = await client.from(table).select("id").eq("id", id).maybeSingle();
    if (error || !data) return key;
  }
  return null;
}
