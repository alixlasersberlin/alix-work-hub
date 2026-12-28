// ALIX COLLECT – Sperr-/Entsperr-Befehle an AlixSmart-Geräte pushen
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { machineAuthorized } from '../_shared/job-auth.ts';
import { assertCollectActionAllowed, assertBankDataFresh, CollectSecurityError } from '../_shared/collect-security.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const ALLOWED = ['Super Admin', 'Admin', 'Finance', 'Buchhaltung Admin'];

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY);

  try {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const isCron = machineAuthorized(req, Deno.env.get('CRON_SECRET') ?? '', SERVICE_KEY)
      || machineAuthorized(req, Deno.env.get('COLLECT_CRON_SECRET') ?? '', '');
    let actor: string | null = null;
    let readClient = admin;
    let tenantIds: string[] = [];
    if (!isCron) {
      const access = await requireCallerAccess(req, corsHeaders, ALLOWED);
      if ('response' in access) return access.response;
      actor = access.user.id; readClient = access.caller; tenantIds = access.tenants.map(t => t.id);
    }

    const body = await req.json().catch(() => ({}));
    const deviceLinkId: string | null = body?.device_link_id ?? null;

    let query = readClient.from('collect_device_links').select('*');
    if (deviceLinkId) query = query.eq('id', deviceLinkId);
    else query = query.or('push_status.is.null,push_status.eq.pending').limit(200);

    const { data: links, error } = await query;
    if (error) throw new Error(error.message);
    if (!links?.length) return json({ success: true, pushed: 0, message: 'Nichts zu übertragen' });

    let pushed = 0;
    const failures: string[] = [];

    for (const l of links) {
      if (!l.case_id) { failures.push('Fallzuordnung nicht bestätigt'); continue; }
      try { await assertBankDataFresh(admin); await assertCollectActionAllowed(admin, l.case_id); }
      catch (error) { if (error instanceof CollectSecurityError && error.status === 423) { failures.push('Dauerhafte Sicherheitssperre aktiv'); continue; } throw error; }
      if (!isCron) {
        const { data: parent, error: parentError } = await readClient.from('collect_cases').select('tenant_id').eq('id', l.case_id).maybeSingle();
        if (parentError || !parent?.tenant_id || !tenantIds.includes(parent.tenant_id)) { failures.push('Fallfirma nicht bestätigt'); continue; }
      }
      const blocked = !!(l.spare_parts_block || l.comfort_features_block);
      const eventType = blocked ? 'collect_block' : 'collect_unblock';

      const { error: evErr } = await admin.from('alixsmart_events').insert({
        device_serial: l.device_serial ?? l.serial_number,
        event_type: eventType,
        event_at: new Date().toISOString(),
        payload: {
          source: 'alix_collect',
          case_id: l.case_id,
          customer_name: l.customer_name,
          spare_parts_block: !!l.spare_parts_block,
          comfort_features_block: !!l.comfort_features_block,
          serial_number: l.serial_number ?? null,
          reason: l.block_note ?? 'Zahlungsverzug',
        },
      });

      if (evErr) {
        console.error('push failed', l.id, evErr.message);
        failures.push(`${l.device_serial ?? l.serial_number}: ${evErr.message}`);
        await admin.from('collect_device_links').update({ push_status: 'failed' }).eq('id', l.id);
        continue;
      }

      await admin.from('collect_device_links').update({
        push_status: 'pushed',
        pushed_at: new Date().toISOString(),
      }).eq('id', l.id);
      pushed++;

      if (l.case_id) {
        await admin.from('collect_events').insert({
          case_id: l.case_id,
          event_type: blocked ? 'device_blocked' : 'device_unblocked',
          channel: 'device',
          direction: 'outbound',
          subject: `${blocked ? 'Sperre' : 'Entsperrung'} an Gerät ${l.device_serial ?? l.serial_number} übertragen`,
          actor,
          automated: isCron,
          meta: { device_serial: l.device_serial ?? l.serial_number, blocked },
        });
      }
    }

    return json({ success: true, pushed, failed: failures.length, failures });
  } catch (e: any) {
    if (e instanceof CollectSecurityError) return json({ error: e.message }, e.status);
    console.error('collect-device-push failed');
    return json({ error: 'Geräteübertragung nicht bestätigt' }, 500);
  }
});
