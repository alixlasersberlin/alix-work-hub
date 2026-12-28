/** Future default only. Existing invoices retain their original amount/components. */
export const FUTURE_RETURN_DEBIT_FEE_EUR = 42;
export function assertFutureFeeCreationAllowed(): never {
  throw new Error('Rücklastschriftgebühr: Vorgabe 42,00 EUR. Konkrete Vertrags-/Rechts- und Komponentenfreigabe fehlt; keine neue Gebührenforderung erstellt. Fall bleibt in Finanz-Klärung.');
}

export function assertReturnDebitFeeHandling(input: { chargeCustomer: boolean; feeHandling: string }): void {
  if (input.chargeCustomer || ['weiterberechnen', 'gebuehrenrechnung'].includes(input.feeHandling)) assertFutureFeeCreationAllowed();
}
