// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/issuer.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// Nur gesperrter Selfservice-Entwurf. Aussteller je Vertrag – unveränderlich am Vertrag abgelegt.
//  * ALIX: Bestand. Verträge, die vor der Betreiberentscheidung vom 26.12.2026 (20:46 UTC) entstanden sind, bleiben bei der Alix Lasers GmbH
//          (Firmendaten laut verbindlicher Korrektur 19:29 UTC). Es entsteht kein neuer Alix-Vertrag mehr.
//  * MM:   Medi Metropole GmbH – alleinige Vertragspartnerin und Rechnungsausstellerin für NEUE Selfservice-Verträge; eigener Mandant,
//          eigene Kunden, eigener Nummernkreis. Nie eine Zuordnung zu Alix Deutschland (zoho_eu_1), kein Rückfall auf Alix.
// Geschäftsführung der Medi Metropole GmbH: Huong Tran (Betreiberbestätigung 26.12.2026, 21:26 UTC).
// Nicht gelieferte Angaben (Steuernummer, Fax, Briefbogen) bleiben leer – nichts wird erfunden.
import { CONFIRMED_INVOICE_COMPANY } from '../../_shared/invoice-document-rules.ts';

export type IssuerCode = 'ALIX' | 'MM';
export type Issuer = {
  code: IssuerCode; name: string; street: string; city: string; country: string; court: string; register: string; vatId: string;
  phone: string; fax: string | null; email: string; director: string | null; signoff: string;
  /** Bezeichnung vor dem Namen der Vertretung; ohne Angabe die bisherige Bestandsformulierung. */
  directorTitle?: string;
  /** Mandant und Quelle der Belege in AlixWork; bei ALIX der Bestand (Mandant DE, Belegquelle 'internal'). */
  tenantCode: string; invoiceSource: string;
  /** Kennungen der Fassungen, die zu diesem Aussteller gehören. */
  documents: { terms_version: string; payment_authorization_version: string };
  /** Der vorhandene Briefbogen gehört der Alix Lasers GmbH und wird nur für deren Bestandsbelege verwendet. */
  letterhead: boolean;
};

export const ISSUERS: Record<IssuerCode, Issuer> = {
  ALIX: {
    ...CONFIRMED_INVOICE_COMPANY, code: 'ALIX',
    street: 'Zeppelinstraße 3', city: '12529 Schönefeld-Waltersdorf', country: 'Deutschland',
    court: 'Amtsgericht Berlin-Charlottenburg', register: 'HRB 245388', vatId: 'DE321691012',
    phone: '+49 30 577 127 45', fax: '+49 30 577 127 46', email: 'help@alix-operation.de', signoff: 'Alix Lasers Finance',
    tenantCode: 'DE', invoiceSource: 'internal',
    documents: { terms_version: 'EA-B2B-2026-12-26-V1.0', payment_authorization_version: 'EA-KARTE-2026-12-26-V1.0' }, letterhead: true,
  },
  MM: {
    code: 'MM', name: 'Medi Metropole GmbH', street: 'Lilienthalstraße 4', city: '12529 Schönefeld-Waltersdorf', country: 'Deutschland',
    court: 'Amtsgericht Charlottenburg', register: 'HRB 239565 B', vatId: 'DE353962891',
    phone: '+49 30 577 127 42', fax: null, email: 'support@medi-metropole.de', director: 'Huong Tran', directorTitle: 'Geschäftsführung', signoff: 'Medi Metropole GmbH',
    tenantCode: 'MM', invoiceSource: 'mm_internal',
    documents: { terms_version: 'EA-MM-B2B-2026-12-26-V1.0', payment_authorization_version: 'EA-MM-KARTE-2026-12-26-V1.0' }, letterhead: false,
  },
};
/** Einziger Aussteller, unter dem ein NEUER Vertrag oder eine neue Vorabprüfung angenommen wird. */
export const NEW_CONTRACT_ISSUER: IssuerCode = 'MM';
/** Verträge ohne gespeicherten Aussteller sind Bestand (vor der Einführung des Feldes entstanden). */
export const LEGACY_ISSUER: IssuerCode = 'ALIX';
/** Unbekannte Kennung ergibt nie einen stillen Rückfall: der Aufrufer muss abbrechen. */
export const issuerOf = (code: string | null | undefined): Issuer | null => (code === undefined || code === null ? ISSUERS[LEGACY_ISSUER] : Object.hasOwn(ISSUERS, code) ? ISSUERS[code as IssuerCode] : null);
export const mailSender = (i: Issuer) => ({ from: `${i.name} <${i.email}>`, reply_to: i.email });

/** Bestand (Alix Lasers GmbH) – nur noch für Bestandsverträge. */
export const SELF_SERVICE_ISSUER = ISSUERS.ALIX;
export const SELF_SERVICE_MAIL_SENDER = mailSender(ISSUERS.ALIX);
