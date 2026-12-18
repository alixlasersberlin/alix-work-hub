// Empfänger je Kunde für E-Mail und SMS aus den Gerätesperren: eine Nachricht je Kunde,
// nie eine je Rechnung, damit kein Kunde mehrfach angeschrieben wird.
export type LockRecipient = {
  key: string;
  name: string;
  total: number;
  invoices: string[];
  ids: string[];
  checked: boolean;
};

export function lockRecipients(rows: any[]): LockRecipient[] {
  const map = new Map<string, LockRecipient>();
  for (const r of rows) {
    const key = String(r.customer_number ?? r.customer_id ?? r.customer_name ?? r.id);
    const g = map.get(key) ?? { key, name: r.customer_name ?? '—', total: 0, invoices: [], ids: [], checked: true };
    g.total += Number(r.amount) || 0;
    g.ids.push(r.id);
    if (r.invoice_number) g.invoices.push(r.invoice_number);
    map.set(key, g);
  }
  return [...map.values()];
}

export function fillLockText(text: string, r: Pick<LockRecipient, 'name' | 'total' | 'invoices'>, money: (n: number) => string) {
  return text
    .replace(/\{betrag\}/g, money(r.total))
    .replace(/\{rechnungen\}/g, r.invoices.join(', ') || '—')
    .replace(/\{kunde\}/g, r.name);
}

// Versandgrenze je Mitarbeiter: 20 SMS pro Minute. Ab dieser Menge wird gleichmäßig verteilt gesendet.
export const SMS_PER_MINUTE = 20;
export const smsPauseMs = (count: number) => (count > SMS_PER_MINUTE ? Math.ceil(60000 / SMS_PER_MINUTE) + 200 : 0);
