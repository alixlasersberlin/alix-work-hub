// Nur gesperrter Selfservice-Entwurf. Verbindliche Betreiberkorrektur vom 26.12.2026, 19:29 UTC.
// Vertretungsangabe unverändert aus autorisiertem Bestand; keine Steuernummer erfinden.
import { CONFIRMED_INVOICE_COMPANY } from '../../../supabase/functions/_shared/invoice-document-rules.ts';

export const SELF_SERVICE_ISSUER = {
  ...CONFIRMED_INVOICE_COMPANY,
  street: 'Zeppelinstraße 3',
  city: '12529 Schönefeld-Waltersdorf',
  country: 'Deutschland',
  court: 'Amtsgericht Berlin-Charlottenburg',
  register: 'HRB 245388',
  vatId: 'DE321691012',
  phone: '+49 30 577 127 45',
  fax: '+49 30 577 127 46',
  email: 'help@alix-operation.de',
} as const;

export const SELF_SERVICE_MAIL_SENDER = {
  from: `${SELF_SERVICE_ISSUER.name} <${SELF_SERVICE_ISSUER.email}>`,
  reply_to: SELF_SERVICE_ISSUER.email,
} as const;