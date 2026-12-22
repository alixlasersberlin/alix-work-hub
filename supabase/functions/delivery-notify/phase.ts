// Die Phase steht im Betreff und Text der Kundenmitteilung. Sie darf deshalb nur
// einer der festen Lieferphasen entsprechen – nie freiem Text aus der Anfrage.
export const PHASE_LABELS: Record<string, string> = {
  order_received: "Auftrag eingegangen",
  order_check: "Auftragsprüfung",
  production_planned: "Produktion geplant",
  in_production: "In Produktion",
  qc: "Qualitätsprüfung",
  provisioning: "Bereitstellung",
  tour_planning: "Tourenplanung",
  out_for_delivery: "Auslieferung",
  delivered: "Geliefert",
};

/** Leer/fehlend ⇒ gespeicherte Phase verwenden; unbekannter Wert ⇒ ablehnen. */
export function requestedPhase(value: unknown): { ok: true; phase: string | null } | { ok: false } {
  if (value === undefined || value === null || value === "") return { ok: true, phase: null };
  if (typeof value !== "string" || !Object.hasOwn(PHASE_LABELS, value)) return { ok: false };
  return { ok: true, phase: value };
}
