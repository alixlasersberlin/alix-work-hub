/** Reine Regeln des nächtlichen Vorschlagslaufs – ohne Datenbankzugriff, damit sie isoliert testbar sind. */

/** Belegter Zahlungseingang in EUR/CHF: kein Ausgang, keine Rücklastschrift, keine Dublette, kein erledigter Umsatz. */
export function isIncomingPayment(tx: any): boolean {
  const raw = tx?.amount;
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return false;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0) return false;
  if (String(tx.transaction_type ?? '').trim().toLowerCase() !== 'eingang') return false;
  if (!['EUR', 'CHF'].includes(String(tx.currency ?? '').trim().toUpperCase())) return false;
  if (tx.is_return_debit || tx.is_duplicate) return false;
  return String(tx.status ?? 'offen') === 'offen';
}

/** Gesellschaft, die Bankkonto und Bankbuchung übereinstimmend belegen; Region (EU/CH) allein genügt nie. */
export function verifiedTenant(tx: any, account: any): string | null {
  if (!tx?.tenant_id || !account || account.active === false) return null;
  if (account.id !== tx.bank_account_id || account.tenant_id !== tx.tenant_id) return null;
  if (!String(account.company_id ?? '').trim() || account.company_id !== tx.company_id) return null;
  return tx.tenant_id;
}

const norm = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

export function payerKey(tx: any): string | null {
  const iban = norm(tx.sender_receiver_iban);
  if (iban.length >= 10) return `iban:${iban}`;
  const name = norm(tx.sender_receiver_name);
  if (name.length >= 4) return `name:${name}`;
  return null;
}

/** Bewertet eine Bankbuchung gegen offene Rechnungen (Spiegel von src/lib/bank/matching.ts). */
export function scoreInvoices(tx: any, invoices: any[], learnedCustomerId?: string | null) {
  const hay = norm(
    `${tx.purpose ?? ""} ${tx.booking_text ?? ""} ${tx.end_to_end_reference ?? ""} ${tx.customer_reference ?? ""} ${tx.bank_reference ?? ""}`,
  );
  const payer = norm(tx.sender_receiver_name);
  // Nur ein Zahlungseingang kann eine Kundenrechnung bezahlen – nie der Betrag eines Ausgangs.
  if (!isIncomingPayment(tx)) return [];
  const abs = Number(tx.amount);
  const results: { invoice: any; score: number; reasons: string[] }[] = [];

  for (const inv of invoices) {
    if (!tx.tenant_id || !inv.tenant_id || tx.tenant_id !== inv.tenant_id) continue;
    if (inv.currency && tx.currency && String(inv.currency).toUpperCase() !== String(tx.currency).toUpperCase()) continue;
    let score = 0;
    const reasons: string[] = [];
    const numN = norm(inv.invoice_number);

    if (numN && numN.length >= 4 && hay.includes(numN)) {
      score += 55; reasons.push(`Rechnungsnummer ${inv.invoice_number} im Verwendungszweck`);
    } else if (numN.length >= 5 && hay.includes(numN.slice(-5))) {
      score += 25; reasons.push("Teil der Rechnungsnummer erkannt");
    }
    if (inv.reference_number && norm(inv.reference_number).length >= 4 && hay.includes(norm(inv.reference_number))) {
      score += 20; reasons.push(`Referenznummer ${inv.reference_number} erkannt`);
    }

    const bal = Number(inv.balance ?? 0);
    const total = Number(inv.total ?? 0);
    if (bal > 0 && Math.abs(bal - abs) < 0.01) { score += 30; reasons.push("Offener Betrag stimmt exakt überein"); }
    else if (total > 0 && Math.abs(total - abs) < 0.01) { score += 22; reasons.push("Rechnungsbetrag stimmt exakt überein"); }
    else if (bal > 0 && abs < bal) { score += 6; reasons.push("Teilzahlung möglich"); }
    else if (bal > 0 && abs > bal) { score += 3; reasons.push("Überzahlung möglich"); }

    const cname = norm(inv.customer_name);
    if (cname && payer) {
      if (cname === payer) { score += 20; reasons.push("Kundenname stimmt überein"); }
      else if (cname.length > 4 && (payer.includes(cname) || cname.includes(payer))) { score += 14; reasons.push("Kundenname ähnlich"); }
    }
    if (cname && cname.length > 4 && hay.includes(cname)) { score += 8; reasons.push("Kundenname im Buchungstext"); }
    if (learnedCustomerId && inv.customer_id && inv.customer_id === learnedCustomerId) {
      score += 18; reasons.push("Gelernte Regel: Zahler war bereits diesem Kunden zugeordnet");
    }
    if (score > 0) results.push({ invoice: inv, score: Math.min(100, score), reasons });
  }

  results.sort((a, b) => b.score - a.score);
  const exact = results.filter((r) => Math.abs(Number(r.invoice.balance ?? 0) - abs) < 0.01);
  if (exact.length === 1 && exact[0].score < 95) {
    exact[0].score = Math.min(100, exact[0].score + 10);
    exact[0].reasons.push("Betrag ist eindeutig");
  }
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, 5);
}

