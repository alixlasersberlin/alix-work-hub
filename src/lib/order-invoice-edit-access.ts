/** This is presentation only; the database independently enforces the rule. */
export function canEditOrderAfterInvoice(
  existingPermission: boolean,
  invoiceSentAt: string | null | undefined,
  activeAdmin: boolean,
): boolean {
  return existingPermission && (!invoiceSentAt || activeAdmin);
}