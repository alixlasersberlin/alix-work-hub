// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/outbound.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// NICHT BEREITGESTELLT. Außenwirkungen des Selfservice-Kanals: Zahlungsanforderung an eAnamnese, Rechnungsversand, Zahlungslink, USt-IdNr.-Prüfung.
// Jede Außenwirkung läuft über eine einsetzbare Funktion (fetch, Mailtransport); die Tests setzen Attrappen ein und erreichen nie ein Netz.
import { collectionStatusPath, PATHS, signedHeaders } from './wire.ts';
import { createCardInvoicePdf, paymentWording } from './pdf_card.ts';
import type { InvoiceDocument, Outbound, Store, Verifier } from './core.ts';
import { issuerOf, mailSender } from './issuer.ts';

/** `from`/`reply_to`: Absender des Ausstellers laut gespeichertem Vertrag. */
export type Mail = { from: string; reply_to: string; to: string; subject: string; text: string; attachments?: { filename: string; content: string; content_type: string }[]; idempotency_key: string };
/** Wirft bei Fehlern; `definite: true` = endgültig abgelehnt (wiederholbar), sonst gilt der Versand als unklar und wird nie wiederholt. */
export type MailTransport = (mail: Mail) => Promise<{ id: string }>;
export type OutboundConfig = {
  store: Store; fetch: typeof fetch; mail: MailTransport;
  eaOrigin: string; keyId: 'ss-out-sandbox-v1' | 'ss-out-production-v1'; secret: string; now: () => number; nonce: () => string;
  renderPdf?: (d: InvoiceDocument) => Promise<Uint8Array>; archive?: (invoiceId: string, pdfBase64: string) => Promise<void>;
};
const date = (v: string) => `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}`;
const euro = (minor: number) => `${Math.floor(minor / 100).toLocaleString('de-DE')},${String(minor % 100).padStart(2, '0')} €`;
const base64 = (bytes: Uint8Array) => { let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };

/** Text der Rechnungsmail: Zahlungsstand klar benannt, nie eine Überweisungsaufforderung. */
export function invoiceMailText(d: InvoiceDocument): { subject: string; text: string } {
  const pay = paymentWording(d, date);
  return {
    subject: `Ihre Rechnung ${d.number} – eAnamnese`,
    text: `Guten Tag,\n\nanbei erhalten Sie Ihre Rechnung ${d.number} vom ${date(d.invoice_date)} für ${d.price.name} über ${euro(d.price.gross_minor)} als PDF.\n\n`
      + (pay.state === 'paid' ? `Der Betrag wurde am ${date(d.paid_on!)} per Karte bezahlt. Es ist keine Zahlung mehr erforderlich.`
        : 'Der Betrag wird von der in Ihrem eAnamnese-Konto hinterlegten Karte eingezogen. Eine Überweisung ist nicht erforderlich.')
      + `\n\nMit freundlichen Grüßen\n${(issuerOf(d.issuer_code) ?? issuerOf(null)!).signoff}`,
  };
}

export function liveOutbound(cfg: OutboundConfig): Outbound {
  const signed = async (method: string, path: string, eventId: string, body: Uint8Array) => signedHeaders(cfg.secret, {
    keyId: cfg.keyId, method, origin: cfg.eaOrigin, path, timestamp: String(cfg.now()), nonce: cfg.nonce(), eventId, body,
  });
  return {
    async sendCollection(req) {
      const body = new TextEncoder().encode(JSON.stringify(req));
      let res: Response;
      try { res = await cfg.fetch(`${cfg.eaOrigin}${PATHS.collections}`, { method: 'POST', headers: await signed('POST', PATHS.collections, req.event_id, body), body, signal: AbortSignal.timeout(20000) }); }
      catch { return 'uncertain'; }
      const answer = await res.json().catch(() => null) as { status?: string } | null;
      if (res.status === 200 && answer?.status === 'accepted') return 'accepted';
      if (res.status === 422 && answer?.status === 'rejected') return 'rejected';
      return 'uncertain';
    },
    async collectionStatus(id) {
      const path = collectionStatusPath(id);
      let res: Response;
      try { res = await cfg.fetch(`${cfg.eaOrigin}${path}`, { method: 'GET', headers: await signed('GET', path, '', new Uint8Array()), signal: AbortSignal.timeout(20000) }); }
      catch { return 'unreachable'; }
      const answer = await res.json().catch(() => null) as { status?: string } | null;
      if (res.status === 200 && answer?.status === 'accepted') return 'accepted';
      return res.status === 404 ? 'unknown' : 'unreachable';
    },
    async sendInvoiceMail(invoiceId) {
      // Vor dem Mailaufruf ist jeder Fehler endgültig (nichts gesendet); ab dem Aufruf gilt alles außer einer ausdrücklichen Ablehnung als unklar.
      let d: InvoiceDocument | null, pdf: string;
      try {
        d = await cfg.store.document(invoiceId);
        if (!d || !d.recipient) return 'failed';
        pdf = base64(await (cfg.renderPdf ?? ((x) => createCardInvoicePdf(x)))(d));
        if (cfg.archive) await cfg.archive(invoiceId, pdf);
      } catch { return 'failed'; }
      const m = invoiceMailText(d), who = issuerOf(d.issuer_code);
      if (!who) return 'failed';
      try {
        const accepted = await cfg.mail({ ...mailSender(who), to: d.recipient, subject: m.subject, text: m.text, idempotency_key: `ea-ss-invoice-${invoiceId}`, attachments: [{ filename: `Rechnung_${d.number}.pdf`, content: pdf, content_type: 'application/pdf' }] });
        // Kennung des Versands im Mailprotokoll festhalten (der Abschluss durch den Aufrufer ändert danach nichts mehr).
        await cfg.store.finishMail(invoiceId, 'sent', { provider_id: accepted.id }).catch(() => {});
        return 'sent';
      } catch (e) { return (e as { definite?: boolean })?.definite === true ? 'failed' : 'uncertain'; }
    },
    async sendActionMail(a) {
      const who = issuerOf(a.issuer_code);
      if (!who) return 'failed';
      const text = `Guten Tag,\n\nfür die Kartenzahlung Ihrer Rechnung ${a.number} über ${euro(a.gross_minor)} verlangt Ihre Bank eine Bestätigung.\n\n`
        + `Bitte bestätigen Sie die Zahlung über diesen sicheren Link Ihres eAnamnese-Kontos (gültig bis ${date(a.expires_at.slice(0, 10))}):\n${a.url}\n\n`
        + `Es wird dadurch keine weitere Zahlung ausgelöst; eine Überweisung ist nicht erforderlich.\n\nMit freundlichen Grüßen\n${who.signoff}`;
      try {
        // Der Link steht nur in dieser Mail; gespeichert wird ausschließlich sein Hash.
        await cfg.mail({ ...mailSender(who), to: a.recipient, subject: `Kartenbestätigung erforderlich – Rechnung ${a.number}`, text, idempotency_key: `ea-ss-action-${a.number}-${a.expires_at}` });
        return 'sent';
      } catch (e) { return (e as { definite?: boolean })?.definite === true ? 'failed' : 'uncertain'; }
    },
  };
}

/** Sandbox: keine Mail verlässt AlixWork; der Versand wird nur als simuliert vermerkt. */
export const simulatedMail: MailTransport = () => Promise.resolve({ id: 'simulated' });

/** Eigene USt-IdNr.-Prüfung über den öffentlichen VIES-Dienst der EU. Jede Unklarheit ist 'unavailable' (→ manuelle Prüfung). */
export function viesVerifier(fetcher: typeof fetch): Verifier {
  return {
    async vat(vatId) {
      const v = vatId.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (!/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(v)) return 'invalid';
      try {
        const res = await fetcher('https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ countryCode: v.slice(0, 2), vatNumber: v.slice(2) }), signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return 'unavailable';
        const answer = await res.json() as { valid?: unknown; userError?: unknown };
        if (answer.valid === true) return 'valid';
        return answer.valid === false && (answer.userError === 'INVALID' || answer.userError === 'VALID' || answer.userError === undefined) ? 'invalid' : 'unavailable';
      } catch { return 'unavailable'; }
    },
  };
}
