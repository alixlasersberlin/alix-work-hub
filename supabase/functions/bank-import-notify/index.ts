import '../_shared/global-bcc.ts';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@4';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { RECIPIENT, SOURCE, eventId, hasFindings, notifyReview } from './rules.ts';

const count = z.number().int().min(0).max(1000000);
const schema = z.object({
  accountId: z.string().uuid(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  summary: z.object({ rows: count, duplicates: count, invalid: count, reviewRows: count,
    returnDebits: count, parserWarnings: count, requiresReview: z.boolean(), partial: z.boolean() }).strict(),
}).strict().refine(v => [v.summary.duplicates, v.summary.invalid, v.summary.reviewRows, v.summary.returnDebits]
  .every(n => n <= v.summary.rows), 'Zeilenzähler ungültig');

Deno.serve(async req => {
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  try {
    const access = await requireCallerAccess(req, corsHeaders,
      ['Super Admin', 'Admin', 'Finance', 'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH']);
    if ('response' in access) return access.response;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return reply({ error: parsed.error.flatten() }, 400);
    const { accountId, fingerprint, summary } = parsed.data;
    const { data: account, error } = await access.caller.from('bank_accounts')
      .select('id,tenant_id,accounting_area,active').eq('id', accountId).maybeSingle();
    if (error || !account?.active || !access.tenants.some(t => t.id === account.tenant_id)) return reply({ error: 'Forbidden' }, 403);
    // Area-specific staff cannot notify about another accounting area even when they can read it.
    const broad = access.roles.some(r => ['Super Admin', 'Admin', 'Finance', 'Buchhaltung Admin'].includes(r));
    if (!broad && !access.roles.includes(`Buchhaltung ${account.accounting_area}`)) return reply({ error: 'Forbidden' }, 403);
    if (!hasFindings(summary)) return reply({ state: 'no_findings' });
    const gatewayKey = Deno.env.get('LOVABLE_API_KEY');
    const connectionKey = Deno.env.get('RESEND_API_KEY');
    if (!gatewayKey || !connectionKey) return reply({ error: 'Versand nicht konfiguriert' }, 503);
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const id = await eventId(accountId, fingerprint, summary);
    const result = await notifyReview(id, summary, {
      async claim(id) {
        const { error } = await admin.from('integration_logs').insert({ id, source: SOURCE,
          event: 'preview_review', external_id: accountId, status: 'sending',
          user_id: access.user.id, tenant_id: account.tenant_id, payload: { summary } });
        if (error?.code === '23505') return false;
        if (error) throw new Error('Versandnachweis konnte nicht reserviert werden');
        return true;
      },
      async send(id, text) {
        const response = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
          method: 'POST', signal: AbortSignal.timeout(15000),
          headers: { Authorization: `Bearer ${gatewayKey}`, 'X-Connection-Api-Key': connectionKey,
            'Content-Type': 'application/json', 'Idempotency-Key': `bank-review-${id}` },
          body: JSON.stringify({ from: 'Alix Lasers ® <noreply@alixwork.de>', to: [RECIPIENT],
            subject: 'AlixWork · Neue Bankimport-Prüfhinweise', text,
            headers: { 'X-Alix-No-System-Copies': '1' } }),
        });
        if (!response.ok) {
          const details = await response.text();
          console.error(`Bank review provider failed [${response.status}]: ${details}`);
          return { accepted: false, status: response.status, details };
        }
        const body = await response.json();
        return { accepted: typeof body.id === 'string', status: response.status };
      },
      async finish(id, result) {
        const { error } = await admin.from('integration_logs').update({
          status: result.accepted ? 'accepted' : 'unconfirmed',
          message: result.accepted ? 'Anbieter hat Prüfhinweis angenommen' : 'Nicht bestätigt; keine automatische Wiederholung',
          payload: { summary, providerStatus: result.status ?? null },
        }).eq('id', id).eq('source', SOURCE);
        if (error) throw new Error('Versandnachweis unbestätigt; keine automatische Wiederholung');
      },
    });
    return reply(result);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : 'Prüfhinweis nicht bestätigt' }, 500);
  }
});