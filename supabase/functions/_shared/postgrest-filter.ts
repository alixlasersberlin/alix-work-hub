// Werte für PostgREST-.or()-Filter absichern, damit Eingaben keine Filtersyntax bilden.

/** Suchbegriff für ilike-Muster: Filter-Steuerzeichen und Platzhalter entfernen. */
export function filterTerm(value: unknown, max = 100): string {
  return String(value ?? "").replace(/[%_,()*\\"':]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Exakter Vergleichswert, als in Anführungszeichen gesetztes Literal. */
export function quoteFilterValue(value: unknown): string {
  return `"${String(value ?? "").replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}
