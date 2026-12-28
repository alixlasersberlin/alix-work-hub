import { pdfBytes, pdfBase64 } from '../_shared/invoice-document-rules.ts';
import "../_shared/global-bcc.ts";
import * as React from 'npm:react@18.3.1'
import { renderAsync } from 'npm:@react-email/components@0.0.22'
import { sendLovableEmail } from 'npm:@lovable.dev/email-js@0.0.4'
import { TEMPLATES } from '../_shared/transactional-email-templates/registry.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { maskEmail } from '../_shared/security-core.ts';
import { urgentMailHeaders } from '../_shared/mail-priority.ts';
import { requireProcessAccess } from '../_shared/process-access.ts';
import { INVOICE_SEND_ROLES } from '../_shared/security-v42-invoice.ts';
import { assertFinancialRecipientAllowed, assertBankDataFresh, CollectSecurityError } from '../_shared/collect-security.ts';
import { handoverNotice, loadHandedOverInvoices, splitByHandover } from '../_shared/invoice-handover.ts';
import { assertInvoiceReviewAllowed, claimDunning, finishDunning, hasOpenReservation } from '../_shared/dunning-claim.ts';
import { DEPOSIT_FIELDS, resolveDepositClaim, depositNamedBy, loadDepositStages } from '../_shared/deposit-claim.ts';



const SITE_NAME = "Alix Lasers Datacenter"

/**
 * Automatische Absender-Umschaltung: Schlägt der Versand wegen eines
 * Absender-/Domain-Problems (gesperrt, nicht verifiziert, Rate-Limit) fehl,
 * wird automatisch die nächste verfügbare Absenderadresse verwendet.
 */
const SENDER_CHAIN: Array<{ domain: string; from: string }> = [
  { domain: "alixwork.de", from: "Alix Lasers ® <noreply@alixwork.de>" },
]
// Für Anhänge läuft der Versand über Resend – dort ist nur alixwork.de verifiziert
const ATTACHMENT_SENDER_CHAIN: string[] = [
  "Alix Lasers ® <noreply@alixwork.de>",
]
const SENDER_DOMAIN = SENDER_CHAIN[0].domain
const FROM_ADDRESS = SENDER_CHAIN[0].from
const FROM_ADDRESS_ATTACHMENTS = ATTACHMENT_SENDER_CHAIN[0]

/** Fehler, bei denen ein Absenderwechsel sinnvoll ist. */
export function isSenderProblem(msg?: string): boolean {
  if (!msg) return false
  return /domain[_ -]?(suspended|not[_ -]?verified|blocked)|not verified|unverified|forbidden|403|422|sender|from address|rate.?limit|429|quota|throttl/i.test(msg)
}


/** Einfache Plausibilitätsprüfung für Empfängeradressen (verhindert Rückläufer). */
export function isValidEmail(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const email = value.trim()
  if (email.length < 6 || email.length > 254) return false
  if (/[\s,;<>()\[\]\\"]/.test(email)) return false
  if (!/^[^@]+@[^@]+$/.test(email)) return false
  const [local, domain] = email.split('@')
  if (!local || local.length > 64) return false
  if (!/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return false
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false
  if (!/^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/.test(domain)) return false
  const tld = domain.split('.').pop() || ''
  if (!/^[a-zA-Z]{2,24}$/.test(tld)) return false
  if (/^(example|test|localhost|invalid|beispiel)\./i.test(domain) || /^(example|test|localhost|invalid)$/i.test(domain.split('.')[0])) return false
  return true
}
const FROM_DOMAIN = "alixwork.de"

// Globaler Archiv-BCC: erhält automatisch eine Kopie JEDER ausgehenden Mail
const GLOBAL_ARCHIVE_BCC = ['rde@alix-lasers.com']

// Echte Antwortadresse – "noreply" ohne Reply-To gilt bei Spamfiltern als Negativsignal
const REPLY_TO = 'buchhaltung@alix-operation.de'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  const access = await requireProcessAccess(req, corsHeaders, [...INVOICE_SEND_ROLES, 'QM', 'Audit']);
  if ('response' in access) return access.response;

  const apiKey = Deno.env.get('LOVABLE_API_KEY')
  if (!apiKey) {
    console.error('Missing LOVABLE_API_KEY')
    return new Response(
      JSON.stringify({ error: 'Server configuration error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  let templateName: string
  let recipientEmail: string
  let idempotencyKey: string
  let dunningClaimId: unknown = null
  let depositId: unknown = undefined
  let templateData: Record<string, any> = {}
  let extraCc: string[] = []
  let bccEmails: string[] = []
  let skipDefaultCopies = false
  let attachments: Array<{ filename: string; content: string; contentType?: string; content_type?: string }> = []
  let trackingPixelUrl = ''
  let highPriority = false
  let readReceipt = false

  try {
    const body = await req.json()
    templateName = body.templateName || body.template_name
    recipientEmail = body.recipientEmail || body.recipient_email
    idempotencyKey = body.idempotencyKey || body.idempotency_key || crypto.randomUUID()
    dunningClaimId = body.dunningClaimId ?? null
    depositId = body.depositId
    if (body.templateData && typeof body.templateData === 'object') {
      templateData = body.templateData
    }
    if (Array.isArray(body.extraCc)) {
      extraCc = body.extraCc.filter((e: any) => typeof e === 'string' && e.includes('@'))
    }
    if (Array.isArray(body.bcc)) {
      bccEmails = body.bcc.filter((e: any) => typeof e === 'string' && e.includes('@'))
    }
    if (body.skipDefaultCopies === true) skipDefaultCopies = true
    if (body.highPriority === true) highPriority = true
    if (body.readReceipt === true) readReceipt = true
    if (typeof body.trackingPixelUrl === 'string' && body.trackingPixelUrl.startsWith('https://')) {
      trackingPixelUrl = body.trackingPixelUrl
    }
    if (Array.isArray(body.attachments)) {
      attachments = body.attachments.filter((a: any) => a && typeof a.filename === 'string' && typeof a.content === 'string')
    }

  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON in request body' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const isDunning = /mahn|dunning|reminder|collect/i.test(templateName ?? '')
  // Angebote: genau eine Kopie an rde@alix-lasers.com, sonst keine System-Kopien
  const isOffer = templateName === 'alix-sign-invite'
  if (isOffer) {
    extraCc = []
    bccEmails = ['rde@alix-lasers.com']
  }

  // Globalen Archiv-BCC mit aufnehmen (bei Mahnungen NICHT)
  if (!isDunning && !isOffer) {
    for (const archive of GLOBAL_ARCHIVE_BCC) {
      const norm = archive.trim().toLowerCase()
      if (!bccEmails.some(e => e.trim().toLowerCase() === norm)) bccEmails.push(archive)
    }
  }

  // Systemweit: alle Mahnungen ausschliesslich in BCC an k.trinh
  if (isDunning) {
    const dunningBcc = 'k.trinh@alix-operation.de'
    bccEmails = bccEmails.filter(e => !/service@alix-lasers\.com|buchhaltung@alix-lasers\.com|rde@alix-lasers\.com/i.test(e))
    extraCc = extraCc.filter(e => !/service@alix-lasers\.com|buchhaltung@alix-lasers\.com/i.test(e))
    if (!bccEmails.some(e => e.trim().toLowerCase() === dunningBcc)) bccEmails.push(dunningBcc)
    // Zusätzlich immer in Kopie (CC)
    const dunningCc = 'k.trinh@alix-operation.de'
    if (!extraCc.some(e => e.trim().toLowerCase() === dunningCc)) extraCc.push(dunningCc)
  }



  if (!templateName) {
    return new Response(JSON.stringify({ error: 'templateName is required' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const template = TEMPLATES[templateName]
  if (!template) {
    return new Response(
      JSON.stringify({
        error: `Template '${templateName}' not found. Available: ${Object.keys(TEMPLATES).join(', ')}`,
      }),
      { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  const effectiveRecipient = (template as any).to || recipientEmail
  if (!effectiveRecipient) {
    return new Response(
      JSON.stringify({ error: 'recipientEmail is required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
  if (!isValidEmail(effectiveRecipient)) {
    console.warn('invalid recipient rejected', { templateName })
    return new Response(
      JSON.stringify({ error: 'invalid_recipient', message: `Ungültige Empfängeradresse: ${effectiveRecipient}` }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  // deno-lint-ignore no-explicit-any
  let manualDunningClaim: { client: any; id: string } | null = null;
  if (['finance-reminder', 'anzahlung-mahnung', 'ruecklastschrift-mahnung'].includes(templateName)) {
    try {
      const holdClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
      await assertFinancialRecipientAllowed(holdClient, effectiveRecipient);
      await assertBankDataFresh(holdClient);
    } catch (error) {
      return new Response(JSON.stringify({ error: error instanceof CollectSecurityError ? error.message : 'Sicherheitssperre konnte nicht geprüft werden' }), { status: error instanceof CollectSecurityError ? error.status : 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
  }

  // Forderung abgegeben: keine Mahnung und keine Rücklastschriftgebühr zu abgegebenen Rechnungen.
  // Zentrale Sperre für alle Aufrufer; Aufrufer mit gemischten Positionen filtern vorher selbst.
  if (['finance-reminder', 'ruecklastschrift-mahnung', 'ruecklastschrift-gebuehrenrechnung'].includes(templateName)) {
    const numbers = new Set<string>();
    for (const it of Array.isArray(templateData.items) ? templateData.items : []) {
      if (it && typeof it.invoice_number === 'string' && it.invoice_number.trim()) numbers.add(it.invoice_number.trim());
    }
    for (const key of ['reference', 'originalInvoice']) {
      const v = templateData[key];
      if (typeof v === 'string' && v.trim()) numbers.add(v.trim());
    }
    if (numbers.size) {
      try {
        const handoverClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
        const handover = splitByHandover(Array.from(numbers).map((n) => ({ invoice_number: n })), await loadHandedOverInvoices(handoverClient));
        if (handover.handed.length) {
          return new Response(JSON.stringify({ error: `${handoverNotice(handover.partner)} (${handover.handed.map((h) => h.invoice_number).join(', ')}) – nichts versendet.` }), { status: 423, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }
      } catch (_error) {
        return new Response(JSON.stringify({ error: 'Abgabe-Kennzeichen konnte nicht geprüft werden; nichts versendet' }), { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      // Offene Bank-Einzelprüfung: zentrale Sperre für alle Aufrufer, auch für den Versand direkt aus der Oberfläche.
      const reviewClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
      const review = await assertInvoiceReviewAllowed(reviewClient, [], Array.from(numbers));
      if (!review.allowed) {
        return new Response(JSON.stringify({ error: `${review.message} – nichts versendet.` }), { status: review.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      // Rücklastschrift-Mahnung direkt aus der Oberfläche: Reservierung gegen Doppelversand (Serverdienste reservieren selbst).
      if (templateName === 'ruecklastschrift-mahnung' && !access.machine) {
        const claim = await claimDunning(reviewClient, {
          scope: 'return_debit_mail',
          record: `${String(effectiveRecipient).trim().toLowerCase()}:${Array.from(numbers).sort().join(',')}`.replaceAll('|', '/'),
          level: String(templateData.dunningLevel ?? 'manuell').replaceAll('|', '/'), channel: 'email', automatic: false, actor: access.userId,
          invoiceNumbers: Array.from(numbers),
        });
        if (!claim.claimed) {
          return new Response(JSON.stringify({ error: `${claim.message}.` }), { status: claim.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }
        manualDunningClaim = { client: reviewClient, id: claim.id };
      }
    }
    // Mahnung direkt aus der Oberfläche (z. B. Sammel-Mail zu Anzahlungen): ohne eigene, noch offene Reservierung dieses
    // Nutzers reserviert der Versand hier zentral – dieselbe Stufe derselben Forderung geht über keinen Weg zweimal hinaus.
    if (templateName === 'finance-reminder' && !access.machine && depositId !== undefined && depositId !== null) {
      // Erinnerung zu einer Anzahlung: dieselbe Forderung wie Anzahlungsmahnung und Mahnlauf (Auftrag der Anzahlung, aktuelle
      // Anzahlungsstufe). Der Datensatz wird mit den Rechten des Aufrufers gelesen; nichts wird über Betrag oder Name zugeordnet.
      // Nicht sicher auflösbar = kein Versand.
      const refuse = (message: string, status = 409) => new Response(JSON.stringify({ error: message }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      const unclear = 'Die Anzahlung ist nicht eindeutig bestimmbar; bitte einzeln klären – nichts versendet.';
      if (typeof depositId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(depositId)) return refuse(unclear);
      const items = Array.isArray(templateData.items) ? templateData.items : [];
      const { data: dep, error: depError } = await access.client.from('finance_deposits').select(DEPOSIT_FIELDS).eq('id', depositId).maybeSingle();
      if (depError) return refuse('Anzahlung konnte nicht geprüft werden; nichts versendet.', 503);
      if (!dep || items.length !== 1 || !depositNamedBy(dep, items[0]?.invoice_number)) return refuse(unclear);
      const claimClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
      const identity = await resolveDepositClaim(claimClient, dep, await loadDepositStages(claimClient), access.tenantIds, Date.now(), 'reminder');
      if (!identity) return refuse(unclear);
      try {
        const handover = splitByHandover([...identity.invoiceIds.map((v) => ({ invoice_id: v })), ...(identity.invoiceIds.length ? [] : identity.invoiceNumbers.map((n) => ({ invoice_number: n })))], await loadHandedOverInvoices(claimClient));
        if (handover.handed.length) return refuse(`${handoverNotice(handover.partner)} – nichts versendet.`, 423);
      } catch (_error) {
        return refuse('Abgabe-Kennzeichen konnte nicht geprüft werden; nichts versendet', 503);
      }
      const claim = await claimDunning(claimClient, { ...identity, channel: 'email', automatic: false, actor: access.userId });
      if (!claim.claimed) return refuse(`${claim.message}.`, claim.status);
      manualDunningClaim = { client: claimClient, id: claim.id };
    } else if (templateName === 'finance-reminder' && !access.machine) {
      const claimClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
      const reserved = await hasOpenReservation(claimClient, { sendKey: idempotencyKey, claimId: dunningClaimId, userId: access.userId, recipient: effectiveRecipient, invoiceNumbers: Array.from(numbers) });
      if (!reserved) {
        const claim = await claimDunning(claimClient, {
          scope: 'finance_reminder',
          record: `mail:${String(effectiveRecipient).trim().toLowerCase()}:${Array.from(numbers).sort().join(',')}`.replaceAll('|', '/'),
          level: String(templateData.level ?? '').replaceAll('|', '/') || 'unbekannt', channel: 'email', automatic: false, actor: access.userId,
          invoiceNumbers: Array.from(numbers),
        });
        if (!claim.claimed) {
          return new Response(JSON.stringify({ error: `${claim.message}.` }), { status: claim.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }
        manualDunningClaim = { client: claimClient, id: claim.id };
      }
    }
  }

  // Fee invoice mail must carry the same token-protected, archived PDF as the link.
  if (templateName === 'ruecklastschrift-gebuehrenrechnung') {
    try {
      const target = new URL(String(templateData.pdfUrl || ''));
      const expected = new URL(Deno.env.get('SUPABASE_URL')!);
      if (target.origin !== expected.origin || target.pathname !== '/functions/v1/return-debit-fee-invoice-pdf' || !target.searchParams.get('id') || !target.searchParams.get('token')) throw new Error('Ungültiger Gebührenrechnungs-Link');
      const response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error('Gebührenrechnungs-PDF konnte nicht geladen werden');
      const content = pdfBase64(new Uint8Array(await response.arrayBuffer()));
      pdfBytes(content);
      attachments = [{ filename: `${String(templateData.invoiceNumber || 'Gebuehrenrechnung').replace(/[^\w.-]/g, '_')}.pdf`, content, contentType: 'application/pdf' }];
    } catch (e) { return new Response(JSON.stringify({ error: e instanceof Error ? e.message : 'Rechnungs-PDF fehlt. Keine E-Mail versendet.' }), { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }); }
  }

  // Render template
  let html = await renderAsync(React.createElement(template.component, templateData))
  const plainText = await renderAsync(
    React.createElement(template.component, templateData),
    { plainText: true }
  )

  // Optionales Lesesignal (1x1-Pixel) – nur wenn der Aufrufer eine URL mitgibt.
  // Wichtig: Das Pixel kommt ausschliesslich in die Mail an den eigentlichen
  // Empfänger, nicht in interne Kopien (CC/BCC) – sonst würde eine intern
  // geöffnete Kopie fälschlich als "vom Kunden gelesen" gelten.
  const pixelTag = trackingPixelUrl
    ? `<img src="${trackingPixelUrl}" width="1" height="1" alt="" style="display:none" />`
    : ''


  // Einheitlicher deutscher Hinweis-Footer (ersetzt den englischen Standardtext)
  const FOOTER_TEXT =
    'Sie erhalten diese Nachricht über Ihren Account der Alix Lasers ®. Bitte lesen Sie den Inhalt aufmerksam, damit es zu keiner weiteren Maßnahme kommt.'
  const confirmLink = ''
  const UNSUBSCRIBE_URL = 'https://www.alix-lasers.de'
  // Vollständige Absenderangabe im Footer (Pflichtangaben + Vertrauenssignal für Spamfilter)
  const IMPRINT_TEXT =
    'Alix Lasers GmbH · Zeppelinstrasse 3 · 12529 Schönefeld-Waltersdorf · Deutschland · ' +
    `Antworten an: ${REPLY_TO}`
  const footerHtml =
    `${confirmLink}<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e5e5;color:#8a8a8a;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px">${FOOTER_TEXT}` +
    ` <a href="${UNSUBSCRIBE_URL}" style="color:#8a8a8a;text-decoration:underline">${UNSUBSCRIBE_URL.replace('https://', '')}</a>` +
    `<br />${IMPRINT_TEXT}</div>`
  html = html.includes('</body>') ? html.replace('</body>', `${footerHtml}</body>`) : html + footerHtml
  const htmlPrimary = pixelTag
    ? (html.includes('</body>') ? html.replace('</body>', `${pixelTag}</body>`) : html + pixelTag)
    : html
  const htmlFor = (r: { keySuffix: string }) => (r.keySuffix === 'primary' ? htmlPrimary : html)
  const plainTextWithFooter = `${plainText}\n\n${FOOTER_TEXT} ${UNSUBSCRIBE_URL}\n${IMPRINT_TEXT}`


  const resolvedSubject =
    typeof template.subject === 'function'
      ? template.subject(templateData)
      : template.subject

  // Send directly via Lovable email API
  try {
    const tokenBytes = new Uint8Array(32)
    crypto.getRandomValues(tokenBytes)
    const unsubscribeToken = Array.from(tokenBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')

    const baseSubject = resolvedSubject
    const recipients: Array<{ email: string; subjectPrefix?: string; keySuffix: string }> = [
      { email: effectiveRecipient, keySuffix: 'primary' },
    ]
    const seen = new Set<string>([effectiveRecipient.toLowerCase()])
    extraCc.forEach((email, idx) => {
      const k = email.toLowerCase()
      if (seen.has(k)) return
      seen.add(k)
      recipients.push({ email, subjectPrefix: '[Kopie] ', keySuffix: `copy-extra-${idx}` })
    })
    bccEmails.forEach((email, idx) => {
      const k = email.toLowerCase()
      if (seen.has(k)) return
      seen.add(k)
      recipients.push({ email, keySuffix: `bcc-${idx}` })
    })

    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const isRateLimited = (msg?: string) => !!msg && /429|rate.?limit|high demand/i.test(msg)

    // Aktueller Absender-Index – wird bei Absenderproblemen automatisch erhöht
    // und gilt dann für alle weiteren Empfänger dieses Aufrufs.
    let senderIdx = 0
    let attachmentSenderIdx = 0
    let resendDisabled = false
    // Priorität und Lesebestätigung gehen nur über den Versandweg mit eigenen Kopfzeilen;
    // der Aufrufer erfährt, ob sie die Kundenmail tatsächlich getragen hat.
    const urgentHeaders = urgentMailHeaders({ highPriority, readReceiptTo: readReceipt ? REPLY_TO : null })
    let urgentApplied = false
    const usedSenders: string[] = []

    // Versand über den Resend-Gateway: hier bestimmen wir den kompletten
    // Inhalt selbst – ohne fremden Abmelde-Hinweis/Abmeldelink.
    const sendWithAttachments = async (r: typeof recipients[number]) => {
      const resendKey = Deno.env.get('RESEND_API_KEY')
      if (!resendKey) throw new Error('RESEND_API_KEY not configured (für Anhänge erforderlich)')
      const from = ATTACHMENT_SENDER_CHAIN[attachmentSenderIdx] ?? ATTACHMENT_SENDER_CHAIN[0]
      usedSenders.push(from)
      const res = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'X-Connection-Api-Key': resendKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [r.email],
          subject: `${r.subjectPrefix ?? ''}${baseSubject}`,
          html: htmlFor(r),

          text: plainTextWithFooter,
          reply_to: REPLY_TO,
          // service@alix-lasers.com ist beim Anbieter gesperrt und würde die ganze Mail unterdrücken – keine Service-Kopie.
          headers: {
            ...(isOffer ? { 'X-Alix-No-System-Copies': '1' } : {}),
            ...(r.keySuffix === 'primary' ? urgentHeaders : {}),
            'List-Unsubscribe': `<mailto:${REPLY_TO}?subject=unsubscribe>, <${UNSUBSCRIBE_URL}>`,
          },
          ...(attachments.length > 0
            ? {
                attachments: attachments.map((a: any) => ({
                  filename: a.filename,
                  content: a.content,
                  content_type: a.contentType || a.content_type || 'application/pdf',
                })),
              }
            : {}),
        }),
      })
      const txt = await res.text()
      if (!res.ok) throw new Error(`Resend ${res.status}: ${txt.slice(0, 300)}`)
      if (r.keySuffix === 'primary') urgentApplied = true
      try { return JSON.parse(txt) } catch { return { id: null } }
    }

    const sendOne = async (r: typeof recipients[number], maxAttempts: number) => {
      let attempt = 0
      let switched = 0
      const maxSwitches = Math.max(SENDER_CHAIN.length, ATTACHMENT_SENDER_CHAIN.length) - 1
      while (true) {
        try {
          if (attachments.length > 0) return await sendWithAttachments(r)
          // Bevorzugt Resend: dort erscheint kein fremder Abmeldelink.
          if (Deno.env.get('RESEND_API_KEY') && !resendDisabled) {
            try {
              return await sendWithAttachments(r)
            } catch (resendErr: any) {
              if (isDunning) throw resendErr; // Uncertain financial sends never switch providers.
              console.warn('Resend-Versand fehlgeschlagen, Fallback auf Lovable', {
                grund: resendErr?.message?.slice(0, 200),
              })
              if (isSenderProblem(resendErr?.message) && attachmentSenderIdx + 1 < ATTACHMENT_SENDER_CHAIN.length) {
                attachmentSenderIdx++
                continue
              }
              resendDisabled = true
            }
          }
          const sender = SENDER_CHAIN[senderIdx] ?? SENDER_CHAIN[0]
          usedSenders.push(sender.from)
          return await sendLovableEmail(

            {
              to: r.email,
              from: sender.from,
              sender_domain: sender.domain,
              subject: `${r.subjectPrefix ?? ''}${baseSubject}`,
              html: htmlFor(r),
              text: plainTextWithFooter,
              purpose: 'transactional',
              idempotency_key: `${idempotencyKey}-${r.keySuffix}-s${senderIdx}`,
              unsubscribe_token: unsubscribeToken,
            },
            { apiKey },
          )
        } catch (err: any) {
          const msg = err?.message as string | undefined
          if (isRateLimited(msg) && !isDunning && attempt < maxAttempts) {
            attempt++
            // Backoff: 2s, 4s, 8s, 15s ... (cap 15s) + jitter
            const backoff = Math.min(15000, 2000 * Math.pow(2, attempt - 1))
            const jitter = Math.floor(Math.random() * 1000)
            await sleep(backoff + jitter)
            continue
          }
          // Automatischer Absenderwechsel bei Domain-/Absenderproblemen
          if (isSenderProblem(msg) && !isDunning && switched < maxSwitches) {
            switched++
            const hasNext = attachments.length > 0
              ? attachmentSenderIdx + 1 < ATTACHMENT_SENDER_CHAIN.length
              : senderIdx + 1 < SENDER_CHAIN.length
            if (hasNext) {
              if (attachments.length > 0) attachmentSenderIdx++
              else senderIdx++
              console.warn('Absender wird automatisch gewechselt', {
                grund: msg?.slice(0, 200),
                neuerAbsender: attachments.length > 0
                  ? ATTACHMENT_SENDER_CHAIN[attachmentSenderIdx]
                  : SENDER_CHAIN[senderIdx].from,
              })
              attempt = 0
              await sleep(500)
              continue
            }
          }
          throw err
        }
      }
    }


    // Send every recipient synchronously so required copies/BCC are actually
    // accepted by the email provider before the function returns.
    const results: PromiseSettledResult<any>[] = []
    for (let i = 0; i < recipients.length; i++) {
      try {
        const value = await sendOne(recipients[i], i === 0 ? 6 : 3)
        results.push({ status: 'fulfilled', value } as PromiseFulfilledResult<any>)
      } catch (reason: any) {
        results.push({ status: 'rejected', reason } as PromiseRejectedResult)
      }
      if (i < recipients.length - 1) await sleep(1200)
    }

    const failures = results
      .map((res, i) => ({ res, recipient: recipients[i].email }))
      .filter((x) => x.res.status === 'rejected')

    if (failures.length > 0) {
      console.error('Some email sends failed', failures.map((f) => ({
        recipient: maskEmail(f.recipient),
        error: (f.res as PromiseRejectedResult).reason?.message,
      })))
    }

    // Persist a row per recipient in email_send_log so BCC/copy delivery is auditable.
    try {
      const serviceClient = createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
        { auth: { autoRefreshToken: false, persistSession: false } },
      )
      const rows = recipients.map((r, i) => {
        const res = results[i]
        const ok = res.status === 'fulfilled'
        const role = i === 0 ? 'primary' : (r.subjectPrefix ? 'copy' : 'bcc')
        const value: any = ok ? (res as PromiseFulfilledResult<any>).value : null
        const providerMsgId = value?.id ?? value?.message_id ?? value?.messageId ?? null
        return {
          source_id: idempotencyKey,
          recipient_email: r.email,
          subject: `${r.subjectPrefix ?? ''}${baseSubject}`,
          template: templateName,
          status: ok ? 'sent' : 'failed',
          provider_message_id: providerMsgId,
          sent_at: ok ? new Date().toISOString() : null,
          metadata: {
            role,
            idempotency_key: `${idempotencyKey}-${r.keySuffix}`,
            sender_used: attachments.length > 0
              ? (ATTACHMENT_SENDER_CHAIN[attachmentSenderIdx] ?? ATTACHMENT_SENDER_CHAIN[0])
              : (SENDER_CHAIN[senderIdx] ?? SENDER_CHAIN[0]).from,

            ...(ok ? {} : { error: (res as PromiseRejectedResult).reason?.message ?? 'unknown' }),
          },
        }
      })
      const { error: logErr } = await serviceClient.from('email_send_log').insert(rows)
      if (logErr) console.error('email_send_log insert failed', logErr.message)
    } catch (e: any) {
      console.error('email_send_log unexpected error', e?.message ?? e)
    }

    const primaryOk = results[0].status === 'fulfilled'
    console.log('Transactional email sent', {
      templateName,
      effectiveRecipient: maskEmail(effectiveRecipient),
      primaryOk,
      copiesSent: results.slice(1).filter((r) => r.status === 'fulfilled').length,
      copyRecipients: recipients.slice(1).map((r) => maskEmail(r.email)),
    })

    if (!primaryOk) {
      const err = (results[0] as PromiseRejectedResult).reason
      const limited = isRateLimited(err?.message)
      // Nur die ausdrückliche Ablehnung wegen Überlastung gibt die Reservierung frei; alles andere bleibt unklar.
      if (limited && manualDunningClaim) await finishDunning(manualDunningClaim.client, manualDunningClaim.id, 'failed')
      return new Response(
        JSON.stringify({
          error: limited
            ? 'E-Mail-Anbieter ist gerade überlastet (Rate-Limit). Bitte in einer Minute erneut senden.'
            : (err?.message || 'Failed to send email'),
          rate_limited: limited,
        }),
        { status: limited ? 429 : 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (manualDunningClaim) await finishDunning(manualDunningClaim.client, manualDunningClaim.id, 'sent')
    return new Response(JSON.stringify({
      success: true,
      ...(highPriority || readReceipt ? { urgent_applied: urgentApplied } : {}),
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error: any) {
    console.error('Failed to send email', { error: error?.message || error, templateName, effectiveRecipient: maskEmail(effectiveRecipient) })
    return new Response(
      JSON.stringify({ error: error?.message || 'Failed to send email' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
