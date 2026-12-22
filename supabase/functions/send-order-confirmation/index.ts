import "../_shared/global-bcc.ts";
// Sends an "Auftragsbestätigung" email with a link to the stamped signed PDF
// OR a fallback PDF generated from order data when no Alix Sign signature exists.
// Body: { signature_id?, order_id, recipient_email?, cc_creator?: boolean }
import { createClient } from 'npm:@supabase/supabase-js@2'
import { sendLovableEmail } from 'npm:@lovable.dev/email-js@0.0.4'
import * as React from 'npm:react@18.3.1'
import { renderAsync } from 'npm:@react-email/components@0.0.22'
import { TEMPLATES } from '../_shared/transactional-email-templates/registry.ts'
import { requireCallerAccess } from '../_shared/caller-access.ts'
import { OrderConfirmationBody, ORDER_CONFIRMATION_ROLES, sameMailRecipient } from '../_shared/security-v42-mail.ts'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'
import { maskEmail } from '../_shared/security-core.ts';
import { callerSourceAllowed } from '../_shared/caller-source-access.ts';
import { offerPurchasePrice } from '../_shared/purchase-price.ts'

const SITE_NAME = 'Alix Lasers I Datacenter'
const SENDER_DOMAIN = 'alixwork.de'
const FROM_DOMAIN = 'alixwork.de'
const PUBLIC_BASE = 'https://alixwork.de'

async function signOrderToken(orderId: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`order-fallback:${orderId}`))
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders })
  const access = await requireCallerAccess(req, corsHeaders, ORDER_CONFIRMATION_ROLES)
  if ('response' in access) return access.response

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const apiKey = Deno.env.get('LOVABLE_API_KEY') ?? ''
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  const userClient = access.caller
  const parsed = OrderConfirmationBody.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return new Response(JSON.stringify({ error: parsed.error.flatten().fieldErrors }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  const body = parsed.data
  const signatureId: string | undefined = body.signature_id
  const orderId: string | undefined = body.order_id
  const recipientEmailOverride: string | undefined = body.recipient_email
  if (!signatureId && !orderId) {
    return new Response(JSON.stringify({ error: 'signature_id or order_id required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  }

  let download_url: string
  let customer_name: string | undefined
  let customer_email_fallback: string | undefined
  let orderNumber: string | undefined
  let offerNumber: string | undefined
  let signedAt: string | undefined
  let totalAmountStr: string | undefined
  let createdBy: string | undefined
  let salespersonName: string | undefined
  let vatMode: string | undefined

  const fmt = (n: number, c = 'EUR') => new Intl.NumberFormat('de-DE', { style: 'currency', currency: c }).format(n)

  if (signatureId) {
    const { data: sig } = await userClient
      .from('alix_sign_signatures')
      .select('id, sign_request_id, signer_email, signer_name, offer_number, created_at')
      .eq('id', signatureId).maybeSingle()
    if (!sig) return new Response(JSON.stringify({ error: 'Signature not found' }), { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

    const { data: r } = await userClient
      .from('alix_sign_requests')
      .select('id, customer_id, offer_number, offer_payload, customer_name, customer_email, token, created_by, signed_at')
      .eq('id', sig.sign_request_id).maybeSingle()
    if (!r) return new Response(JSON.stringify({ error: 'Sign request not found' }), { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    const { data: signatureCustomer } = await userClient.from('customers').select('id, source_system').eq('id', r.customer_id).maybeSingle()
    const source = signatureCustomer?.source_system
    if (!source || !await callerSourceAllowed(userClient, access.tenants, source)) return new Response('Forbidden', { status: 403, headers: corsHeaders })

    customer_name = r.customer_name || undefined
    customer_email_fallback = r.customer_email || sig.signer_email || undefined
    offerNumber = r.offer_number || sig.offer_number || undefined
    signedAt = r.signed_at ? new Date(r.signed_at).toLocaleString('de-DE') : new Date(sig.created_at).toLocaleString('de-DE')
    const gross = (r as any).offer_payload?.totals?.gross
    if (gross) totalAmountStr = fmt(offerPurchasePrice((r as any).offer_payload))
    createdBy = r.created_by || undefined

    if (orderId) {
      const { data: ord } = await userClient.from('orders').select('customer_id, order_number, internal_number, salesperson_name, vat_display_mode, source_system').eq('id', orderId).maybeSingle()
      const baseOffer = String(r.offer_number ?? '').replace(/^(ANG-|AB-)/i, '')
      const matchingNumber = [ord?.order_number, ord?.internal_number].some(number => typeof number === 'string' && !!baseOffer && number.replace(/^(ANG-|AB-)/i, '') === baseOffer)
      if (!ord || ord.customer_id !== r.customer_id || ord.source_system !== source || !matchingNumber) {
        return new Response('Auftrag und Signaturzuordnung nicht bestätigt', { status: 403, headers: corsHeaders })
      }
      orderNumber = ord?.internal_number || ord?.order_number || undefined
      salespersonName = (ord as any)?.salesperson_name || undefined
      const m = (ord as any)?.vat_display_mode
      if (m === 'netto' || m === 'brutto') vatMode = m
    }
    const modeQs = vatMode ? `&mode=${vatMode}` : ''
    download_url = `${PUBLIC_BASE}/pdf/ab?signature_id=${sig.id}&token=${encodeURIComponent(r.token)}${modeQs}`

  } else {
    // Fallback: PDF from order data
    if (!orderId) return new Response('order_id required', { status: 400, headers: corsHeaders })
    const { data: ord } = await userClient.from('orders')
      .select('id, customer_id, order_number, internal_number, total_amount, currency, billing_address, salesperson_name, vat_display_mode, source_system')
      .eq('id', orderId).maybeSingle()
    if (!ord) return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    if (!ord.source_system || !await callerSourceAllowed(userClient, access.tenants, ord.source_system)) return new Response('Forbidden', { status: 403, headers: corsHeaders })
    salespersonName = (ord as any).salesperson_name || undefined
    const m = (ord as any).vat_display_mode
    if (m === 'netto' || m === 'brutto') vatMode = m


    const { data: cust } = ord.customer_id
      ? await userClient.from('customers').select('company_name, contact_name, email').eq('id', ord.customer_id).eq('source_system', ord.source_system).maybeSingle()
      : { data: null as any }
    const token = await signOrderToken(ord.id, SUPABASE_SERVICE_ROLE_KEY)
    const modeQs = vatMode ? `&mode=${vatMode}` : ''
    download_url = `${PUBLIC_BASE}/pdf/ab?order_id=${ord.id}&token=${token}${modeQs}`

    orderNumber = ord.internal_number || ord.order_number || undefined
    customer_name = cust?.company_name || cust?.contact_name || (ord.billing_address as any)?.name || undefined
    customer_email_fallback = cust?.email || undefined
    if (ord.total_amount != null) totalAmountStr = fmt(Number(ord.total_amount), ord.currency || 'EUR')
    signedAt = new Date().toLocaleString('de-DE')
  }

  if (!sameMailRecipient(recipientEmailOverride, customer_email_fallback)) return new Response(JSON.stringify({ error: 'Empfänger stimmt nicht mit gespeichertem Kunden überein' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  const tpl = TEMPLATES['order-confirmation']
  const data = {
    customer_name,
    order_number: orderNumber,
    offer_number: offerNumber,
    signed_at: signedAt,
    total_amount: totalAmountStr,
    download_url,
  }
  const html = await renderAsync(React.createElement(tpl.component, data))
  const text = await renderAsync(React.createElement(tpl.component, data), { plainText: true })
  const subject = typeof tpl.subject === 'function' ? tpl.subject(data) : tpl.subject

  const primary = recipientEmailOverride || customer_email_fallback
  if (!primary) {
    return new Response(JSON.stringify({ error: 'No recipient email' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  }

  const recipients: { email: string; subjectPrefix?: string; key: string }[] = [
    { email: primary, key: 'primary' },
    { email: 'rde@alix-lasers.com', subjectPrefix: '[Kopie] ', key: 'rde' },
  ]
  if (createdBy) {
    const { data: creator } = await admin.auth.admin.getUserById(createdBy)
    const ce = creator?.user?.email
    if (ce && ce.toLowerCase() !== primary.toLowerCase() && ce.toLowerCase() !== 'rde@alix-lasers.com' && ce.toLowerCase() !== 'homebln@icloud.com') {
      recipients.push({ email: ce, subjectPrefix: '[Kopie] ', key: 'creator' })
    }
  }
  // Vertriebspartner (salesperson) als BCC hinzufügen
  if (salespersonName) {
    const { data: sp } = await admin
      .from('user_profiles')
      .select('email')
      .ilike('full_name', salespersonName)
      .maybeSingle()
    const spEmail = sp?.email
    if (spEmail && !recipients.some(r => r.email.toLowerCase() === spEmail.toLowerCase())) {
      recipients.push({ email: spEmail, subjectPrefix: '[Kopie – Vertriebspartner] ', key: 'salesperson' })
    }

  }

  const results: any[] = []
  const stamp = Date.now()
  const idBase = signatureId || `order-${orderId}`
  for (const rec of recipients) {
    try {
      // Versand über Resend – dort ist alixwork.de verifiziert (Lovable-Mail-API kennt die Domain nicht)
      const resendKey = Deno.env.get('RESEND_API_KEY')
      if (!resendKey) throw new Error('RESEND_API_KEY not configured')
      const res = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'X-Connection-Api-Key': resendKey,
          'Content-Type': 'application/json',
          'Idempotency-Key': `order-conf-${idBase}-${rec.key}-${stamp}`,
        },
        body: JSON.stringify({
          from: `Alix Lasers ® <noreply@${FROM_DOMAIN}>`,
          to: [rec.email],
          bcc: ['service@alix-lasers.com'],
          reply_to: 'buchhaltung@alix-operation.de',
          subject: `${rec.subjectPrefix ?? ''}${subject}`,
          html, text,
        }),
      })
      const txt = await res.text()
      if (!res.ok) throw new Error(`Resend ${res.status}: ${txt.slice(0, 300)}`)
      results.push({ to: rec.email, status: 'sent' })
    } catch (e: any) {
      const detail = e?.message || String(e)
      console.error('order-confirmation send failed', { to: maskEmail(rec.email), key: rec.key, error: detail })
      results.push({ to: rec.email, status: 'failed', error: detail })
    }
  }

  return new Response(JSON.stringify({ success: true, signature_id: signatureId, order_id: orderId, download_url, results }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
})
