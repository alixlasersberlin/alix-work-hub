/** A3: a handover shared in a room names the record only; every recipient loads the details with their own company rights. */
export type HandoverRef = { customer_id: string } | { order_id: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function handoverRef(payload: unknown): HandoverRef | null {
  const ref = (payload as { ref?: Record<string, unknown> } | null)?.ref;
  if (!ref || typeof ref !== "object") return null;
  if (typeof ref.customer_id === "string" && UUID.test(ref.customer_id)) return { customer_id: ref.customer_id };
  if (typeof ref.order_id === "string" && UUID.test(ref.order_id)) return { order_id: ref.order_id };
  return null;
}

export function handoverBroadcast(name: string, context: { customer?: { id?: unknown } | null; focus_order?: { id?: unknown } | null } | null) {
  const ref = handoverRef({ ref: context?.customer?.id ? { customer_id: context.customer.id } : { order_id: context?.focus_order?.id } });
  return ref ? { name, ref } : null;
}
