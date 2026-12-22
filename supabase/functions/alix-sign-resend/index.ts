import "../_shared/global-bcc.ts";
import { createClient } from 'npm:@supabase/supabase-js@2'
import { sendLovableEmail } from 'npm:@lovable.dev/email-js@0.0.4'
import * as React from 'npm:react@18.3.1'
import { renderAsync } from 'npm:@react-email/components@0.0.22'
import { TEMPLATES } from '../_shared/transactional-email-templates/registry.ts'
import { requireCallerAccess } from '../_shared/caller-access.ts'
import { tenantForSource } from '../_shared/parent-tenant.ts'
import { offerPurchasePrice } from '../_shared/purchase-price.ts'

const SITE_NAME = 'Alix Lasers I Datacenter'
const SENDER_DOMAIN = 'alixwork.de'
const FROM_DOMAIN = 'alixwork.de'
const APP_BASE_URL = 'https://www.alixwork.de'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders })
  const access = await requireCallerAccess(req, corsHeaders, ['Super Admin', 'Admin', 'Order'])
  if ('response' in access) return access.response
  const body = await req.json().catch(() => ({}))
  const signatureId: string | undefined = body?.signature_id
  const overrideEmail: string | undefined = body?.email
  if (typeof signatureId !== 'string' || !/^[0-9a-f-]{36}$/i.test(signatureId)) {
    return new Response(JSON.stringify({ error: 'signature_id required' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { data: authorizedSignature, error: authorizedError } = await access.caller.from('alix_sign_signatures').select('id,sign_request_id,customer_id').eq('id', signatureId).maybeSingle()
  if (authorizedError || !authorizedSignature?.customer_id) return new Response(JSON.stringify({ error: 'signature_scope_unconfirmed' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  const { data: customer, error: customerError } = await access.caller.from('customers').select('id,source_system').eq('id', authorizedSignature.customer_id).maybeSingle()
  if (customerError || !customer || !tenantForSource(access.tenants, customer.source_system)) return new Response(JSON.stringify({ error: 'customer_scope_denied' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  const { data: sig, error: sigErr } = await access.caller
    .from('alix_sign_signatures')
    .select('id, sign_request_id, signer_name, signer_email, pdf_data, pdf_hash, created_at')
    .eq('id', signatureId).maybeSingle()
  if (sigErr || !sig) {
    return new Response(JSON.stringify({ error: 'signature not found', detail: sigErr?.message }), {
      status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const { data: r } = await access.caller
    .from('alix_sign_requests')
    .select('id, customer_id, offer_number, customer_name, customer_email, offer_payload')
    .eq('id', sig.sign_request_id).maybeSingle()
  if (!r) {
    return new Response(JSON.stringify({ error: 'request not found' }), {
      status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  if (r.customer_id !== authorizedSignature.customer_id || (overrideEmail && overrideEmail.trim().toLowerCase() !== sig.signer_email?.trim().toLowerCase())) return new Response(JSON.stringify({ error: 'signature_recipient_or_customer_mismatch' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

  // Convert pdf_data (bytea -> hex string via PostgREST) into bytes
  let pdfBytes: Uint8Array | null = null
  try {
    const raw = sig.pdf_data as any
    if (typeof raw === 'string' && raw.startsWith('\\x')) {
      const hex = raw.slice(2)
      pdfBytes = new Uint8Array(hex.length / 2)
      for (let i = 0; i < pdfBytes.length; i++) pdfBytes[i] = parseInt(hex.substr(i * 2, 2), 16)
    } else if (raw && typeof raw === 'object' && raw.type === 'Buffer') {
      pdfBytes = new Uint8Array(raw.data)
    }
  } catch (e) { console.error('decode pdf failed', e) }

  let downloadUrl: string | undefined
  if (pdfBytes && pdfBytes.length) {
    try {
      const objectPath = `${r.id}/${sig.id}.pdf`
      const { error: upErr } = await admin.storage
        .from('alix-sign-pdfs')
        .upload(objectPath, pdfBytes, { contentType: 'application/pdf', upsert: true })
      if (upErr) throw upErr
      const { data: requestRow } = await access.caller
        .from('alix_sign_requests')
        .select('token')
        .eq('id', r.id)
        .maybeSingle()
      downloadUrl = requestRow?.token
        ? `${APP_BASE_URL}/sign/pdf/${sig.id}?token=${encodeURIComponent(requestRow.token)}`
        : undefined
    } catch (e: any) {
      console.error('upload failed', e?.message)
    }
  } else {
    console.warn('no pdf bytes recovered for', sig.id)
  }

  const apiKey = Deno.env.get('LOVABLE_API_KEY')
  if (!apiKey) {
    return new Response(JSON.stringify({ error: 'LOVABLE_API_KEY missing' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const tpl = TEMPLATES['alix-sign-confirmation']
  const fmt = (n: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n)
  const data = {
    customer_name: r.customer_name,
    offer_number: r.offer_number,
    signer_name: sig.signer_name,
    signed_at: new Date(sig.created_at).toLocaleString('de-DE'),
    total_amount: r.offer_payload?.totals?.gross ? fmt(offerPurchasePrice(r.offer_payload)) : undefined,
    download_url: downloadUrl,
    pdf_hash: sig.pdf_hash,
  }
  const html = await renderAsync(React.createElement(tpl.component, data))
  const text = await renderAsync(React.createElement(tpl.component, data), { plainText: true })
  const subject = typeof tpl.subject === 'function' ? tpl.subject(data) : tpl.subject
  const tokenBytes = new Uint8Array(32); crypto.getRandomValues(tokenBytes)
  const unsub = Array.from(tokenBytes).map(b => b.toString(16).padStart(2, '0')).join('')
  const recipient = sig.signer_email
  try {
    await sendLovableEmail({
      to: recipient,
      from: "Alix Lasers ® <noreply@alixwork.de>",
      bcc: ["service@alix-lasers.com"],
      sender_domain: SENDER_DOMAIN,
      subject,
      html, text,
      purpose: 'transactional',
      idempotency_key: `alix-sign-conf-resend-${sig.id}-${Date.now()}`,
      unsubscribe_token: unsub,
    }, { apiKey })
    await admin.from('alix_sign_audit_log').insert({
      sign_request_id: r.id,
      action: 'confirmation_email_resent',
      details: { signature_id: sig.id, recipient, download_url_present: !!downloadUrl },
    })
    return new Response(JSON.stringify({ success: true, recipient, download_url: downloadUrl }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (e: any) {
    await admin.from('alix_sign_audit_log').insert({
      sign_request_id: r.id,
      action: 'confirmation_email_resend_failed',
      details: { signature_id: sig.id, recipient, error: e?.message ?? String(e) },
    })
    return new Response(JSON.stringify({ error: e?.message ?? String(e) }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
