import { createClient } from 'npm:@supabase/supabase-js@2'
import { approvedAppOrigin } from '../_shared/security-v42-mail.ts'
import { z } from 'npm:zod@3'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'
import { offerPurchasePrice } from '../_shared/purchase-price.ts'

const RefreshSchema = z.object({
  offer_number: z.string().min(1).max(64),
  pdf_base64: z.string().min(100).max(30_000_000),
})

const DeliverySchema = z.object({ send_email: z.boolean().default(true) })

function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  let s = ''
  for (const b of buf) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
  const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: userData, error: userErr } = await userClient.auth.getUser(auth.replace('Bearer ', ''))
  if (userErr || !userData?.user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const { data: canUse } = await userClient.rpc('can_use_alix_sign')
  if (!canUse) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), {
      status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  let body: any
  try { body = await req.json() } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  // Hinterlegtes Angebots-PDF offener Links durch den aktuellen Stand ersetzen.
  // Kein neuer Link, keine E-Mail; nur Anfragen, die der Aufrufer selbst sehen darf (RLS).
  if (body?.action === 'refresh_pdf') {
    const parsed = RefreshSchema.safeParse(body)
    if (!parsed.success) {
      return new Response(JSON.stringify({ error: parsed.error.flatten().fieldErrors }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    const { data: open, error: openErr } = await userClient
      .from('alix_sign_requests')
      .select('id')
      .eq('offer_number', parsed.data.offer_number)
      .in('status', ['gesendet', 'geöffnet'])
      .gt('expires_at', new Date().toISOString())
    if (openErr) {
      return new Response(JSON.stringify({ error: openErr.message }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    let bytes: Uint8Array
    try {
      const bin = atob(parsed.data.pdf_base64)
      bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    } catch {
      return new Response(JSON.stringify({ error: 'pdf_base64 invalid' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) {
      return new Response(JSON.stringify({ error: 'pdf_base64 is not a PDF' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    let refreshed = 0
    for (const row of open ?? []) {
      const { error: upErr } = await adminClient.storage.from('sig-documents')
        .upload(`alix-sign/${row.id}/angebot.pdf`, bytes, { contentType: 'application/pdf', upsert: true })
      if (upErr) { console.error('alix-sign-create pdf refresh', upErr.message); continue }
      refreshed++
      await adminClient.from('alix_sign_audit_log').insert({
        sign_request_id: row.id,
        action: 'offer_pdf_refreshed',
        details: { offer_number: parsed.data.offer_number, by: userData.user.email },
      })
    }
    return new Response(JSON.stringify({ refreshed }), {
      status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const offerNumber: string | undefined = body?.offer_number
  const delivery = DeliverySchema.safeParse(body)
  if (!delivery.success) {
    return new Response(JSON.stringify({ error: delivery.error.flatten().fieldErrors }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const offerPayload = body?.offer_payload
  const customerId: string | null = body?.customer_id ?? null
  const customerEmail: string | undefined = body?.customer_email
  const customerName: string | undefined = body?.customer_name
  // The signing link carries the token, so it may only point to one of the app's own hosts.
  const baseUrl: string = approvedAppOrigin(body?.base_url, 'https://alixwork.de')
  const pdfBase64: string | null = typeof body?.pdf_base64 === 'string' && body.pdf_base64.length > 100 && body.pdf_base64.length <= 30_000_000 && body.pdf_base64.startsWith('JVBERi0') ? body.pdf_base64 : null
  const expiresDays: number = Math.min(Math.max(Number(body?.expires_days) || 14, 1), 60)

  if (!offerNumber || !offerPayload || !customerEmail) {
    return new Response(JSON.stringify({ error: 'offer_number, offer_payload, customer_email required' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  const token = randomToken(32)
  const expiresAt = new Date(Date.now() + expiresDays * 86400 * 1000).toISOString()

  const { data: ins, error: insErr } = await admin
    .from('alix_sign_requests')
    .insert({
      offer_number: offerNumber,
      offer_payload: offerPayload,
      customer_id: customerId,
      customer_email: customerEmail,
      customer_name: customerName,
      token,
      status: 'gesendet',
      expires_at: expiresAt,
      created_by: userData.user.id,
    })
    .select()
    .single()

  if (insErr || !ins) {
    console.error('alix-sign-create insert error', insErr)
    return new Response(JSON.stringify({ error: insErr?.message || 'Insert failed' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  // Vollständiges Angebots-PDF (identisch zum Angebotseditor) privat ablegen,
  // damit die Signaturseite exakt dieses Dokument anzeigt.
  if (pdfBase64) {
    try {
      const bin = atob(pdfBase64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const { error: upErr } = await admin.storage.from('sig-documents')
        .upload(`alix-sign/${ins.id}/angebot.pdf`, bytes, { contentType: 'application/pdf', upsert: true })
      if (upErr) console.error('alix-sign-create pdf upload', upErr.message)
    } catch (e: any) { console.error('alix-sign-create pdf upload exception', e?.message) }
  }

  await admin.from('alix_sign_audit_log').insert({
    sign_request_id: ins.id,
    action: 'link_created',
    details: { offer_number: offerNumber, by: userData.user.email, send_email: delivery.data.send_email },
    ip_address: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
    user_agent: req.headers.get('user-agent'),
  })

  const signUrl = `${baseUrl.replace(/\/$/, '')}/sign/${token}`
  if (!delivery.data.send_email) {
    return new Response(
      JSON.stringify({ id: ins.id, token, sign_url: signUrl, expires_at: expiresAt, email_sent: false }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  }

  // Invite email — call existing send-transactional-email with user JWT
  try {
    const fmtEur = (n: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n)
    const total = offerPurchasePrice(offerPayload)
    const payment = offerPayload?.payment?.type || ''
    const expiresFmt = new Date(expiresAt).toLocaleDateString('de-DE')

    const emailRes = await fetch(`${SUPABASE_URL}/functions/v1/send-transactional-email`, {
      method: 'POST',
      headers: {
        'Authorization': auth,
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({
        templateName: 'alix-sign-invite',
        recipientEmail: customerEmail,
        idempotencyKey: `alix-sign-invite-${ins.id}`,
        bcc: ['rde@alix-lasers.com'],
        attachments: pdfBase64
          ? [{ filename: `Angebot-${offerNumber}.pdf`, content: pdfBase64, content_type: 'application/pdf' }]
          : undefined,
        templateData: {
          customer_name: customerName,
          offer_number: offerNumber,
          total_amount: total ? fmtEur(total) : undefined,
          payment_type: payment,
          sign_url: signUrl,
          expires_at: expiresFmt,
        },
      }),
    })
    if (!emailRes.ok) {
      const text = await emailRes.text()
      console.error('alix-sign-create email error', text)
      await admin.from('alix_sign_audit_log').insert({
        sign_request_id: ins.id,
        action: 'email_failed',
        details: { error: text.slice(0, 500) },
      })
    } else {
      await admin.from('alix_sign_audit_log').insert({
        sign_request_id: ins.id,
        action: 'email_sent',
        details: { to: customerEmail },
      })
    }
  } catch (e: any) {
    console.error('alix-sign-create email exception', e?.message)
  }

  return new Response(
    JSON.stringify({ id: ins.id, token, sign_url: signUrl, expires_at: expiresAt }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  )
})
