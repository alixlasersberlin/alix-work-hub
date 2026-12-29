/**
 * Periodische Rechnungen ohne registrierte Dubletten (public.invoice_duplicate_registry).
 * Operative Lesewege (Vorschläge, offene Posten, Mahn-/SMS-Kontext, Versandlisten) lesen diese Sicht;
 * die Originaltabelle bleibt für Historie, PDF/Archiv, Sicherung und Abgleich mit der Quelle.
 * Fehlt die Sicht, schlägt der Lesezugriff fehl und der Aufrufer bricht ab (fail-closed).
 */
export const RECURRING_OPERATIONAL = 'zoho_recurring_invoices_operational';
/** Tabellen für operative Rechnungssuche über beide Rechnungsquellen. */
export const OPERATIONAL_INVOICE_TABLES = ['zoho_invoices', RECURRING_OPERATIONAL] as const;
