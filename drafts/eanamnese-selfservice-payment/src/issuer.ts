// Nur gesperrter Selfservice-Entwurf. Betreiberangaben vom 26.12.2026, 19:27 UTC.
// Registerangaben aus autorisiertem Bestand; keine unbestätigte Steuernummer/USt-ID übernehmen.
import { CONFIRMED_INVOICE_COMPANY } from '../../../supabase/functions/_shared/invoice-document-rules.ts';

export const SELF_SERVICE_ISSUER = {
  ...CONFIRMED_INVOICE_COMPANY,
  street: 'Buchsbaumweg 53',
  city: '12357 Berlin',
  country: 'Deutschland',
  phone: '+49 30 577 127 45',
  fax: '+49 30 577 127 46',
  email: 'help@alix-operation.de',
} as const;

export const SELF_SERVICE_MAIL_SENDER = {
  from: `${SELF_SERVICE_ISSUER.name} <${SELF_SERVICE_ISSUER.email}>`,
  reply_to: SELF_SERVICE_ISSUER.email,
} as const;