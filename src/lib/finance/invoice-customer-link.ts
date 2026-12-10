// Kundenverknüpfung einer in AlixWork erstellten Rechnung.
// Die Rechnung trägt die Kennung des Kunden aus dem Quellsystem; hat der Kunde keine
// (in AlixWork angelegte Kunden), wird seine interne Kennung gespeichert. Ohne diese
// Rückfallstufe blieb die Rechnung ohne Kunde und fiel aus Mahnwesen und Kundenakte.
const filled = (v: unknown): string | null => {
  const s = v == null ? '' : String(v).trim();
  return s ? s : null;
};

export function invoiceCustomerLink(externalIds: unknown[], internalCustomerId: unknown): string | null {
  for (const id of externalIds) {
    const v = filled(id);
    if (v) return v;
  }
  return filled(internalCustomerId);
}
