type HoldClient = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export class CollectSecurityError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Missing or uncertain protection state never authorizes a financial action. */
export async function assertCollectActionAllowed(client: HoldClient, caseId: string): Promise<void> {
  const { data, error } = await client.rpc('collect_security_hold_active', { p_case_id: caseId });
  if (error || typeof data !== 'boolean') throw new CollectSecurityError(503, 'Sicherheitssperre konnte nicht geprüft werden; keine Aktion ausgeführt');
  if (data) throw new CollectSecurityError(423, 'Dauerhafter Sicherheitsstopp: bestätigter Rechnungsabgleich und Buchhaltungsfreigabe erforderlich');
}

export async function assertInvoiceActionAllowed(client: HoldClient, invoiceId: string): Promise<void> {
  const { data, error } = await client.rpc('collect_invoice_security_held', { p_invoice_id: invoiceId });
  if (error || typeof data !== 'boolean') throw new CollectSecurityError(503, 'Rechnungssperre konnte nicht geprüft werden; keine Aktion ausgeführt');
  if (data) throw new CollectSecurityError(423, 'Rechnung gehört zu einem dauerhaft sicherheitsgesperrten Inkassofall');
}

export async function assertCustomerActionAllowed(client: HoldClient, customerId: string): Promise<void> {
  const { data, error } = await client.rpc('collect_customer_security_held', { p_customer_id: customerId });
  if (error || typeof data !== 'boolean') throw new CollectSecurityError(503, 'Kundensperre konnte nicht geprüft werden; keine Aktion ausgeführt');
  if (data) throw new CollectSecurityError(423, 'Kunde gehört zu einem dauerhaft sicherheitsgesperrten Inkassofall');
}

export async function assertFinancialRecipientAllowed(client: HoldClient, email: string): Promise<void> {
  const { data, error } = await client.rpc('collect_financial_recipient_held', { p_email: email });
  if (error || typeof data !== 'boolean') throw new CollectSecurityError(503, 'Empfängersperre konnte nicht geprüft werden; keine Nachricht gesendet');
  if (data) throw new CollectSecurityError(423, 'Dauerhafter Sicherheitsstopp verbietet finanzielle Erinnerungen an diesen Kunden');
}

export function storedCollectRecipient(requested: unknown, stored: unknown): string | null {
  if (typeof stored !== 'string' || !stored.trim() || /[\r\n]/.test(stored)) return null;
  const address = stored.trim();
  if (requested !== undefined && requested !== null && requested !== '' &&
      (typeof requested !== 'string' || requested.trim().toLowerCase() !== address.toLowerCase())) return null;
  return address;
}

export function collectTenantAllowed(tenant: unknown, tenants: { id: string }[]): boolean {
  return typeof tenant === 'string' && tenants.some(t => t.id === tenant);
}

export function collectRegionAllowed(roles: string[], currency: unknown, country: unknown): boolean {
  if (roles.some(r => ['Super Admin', 'Admin', 'Finance', 'Buchhaltung Admin'].includes(r))) return true;
  const region = currency === 'CHF' || country === 'CH' ? 'CH' : 'EU';
  return roles.includes(region === 'CH' ? 'Buchhaltung CH' : 'Buchhaltung EU');
}
/** Bank account attribution is currently incomplete, so the safe hold is global.
 * Never use this for ordinary invoice dispatch or draft preparation. */
export async function assertBankDataFresh(client: HoldClient): Promise<void> {
  const { data, error } = await client.rpc('bank_financial_data_held', {});
  if (error || typeof data !== 'boolean') throw new CollectSecurityError(503, 'Bankdatenprüfung nicht verfügbar; keine Mahnung oder Eskalation ausgeführt');
  if (data) throw new CollectSecurityError(423, 'Bankdaten ungeklärt oder veraltet; Mahnung und Eskalation gesperrt bis Konto-/Gesellschaftsnachweis und aktueller Kontoauszug vorliegen');
}
