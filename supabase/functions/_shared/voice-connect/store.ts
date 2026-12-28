import { createClient } from 'npm:@supabase/supabase-js@2';
import { tenantForSource } from '../parent-tenant.ts';
import type { PhoneRow } from './phone.ts';
import type { GreetingName } from './greeting.ts';

export type VoiceMode = 'off' | 'test' | 'active';
export type VoiceSettings = {
  tenant_id: string;
  mode: VoiceMode;
  lookup_enabled: boolean;
  callback_enabled: boolean;
  summary_enabled: boolean;
  expected_agent_id: string | null;
  summary_retention_days: number;
};

export type CallbackInsert = {
  tenant_id: string; idempotency_key: string; conversation_id: string; caller_name: string | null;
  phone_e164: string; concern: string | null; department: string; is_test: boolean;
};

/** Alles, was die Voice-Endpunkte von der Datenbank brauchen – in Tests durch einen Speicher im RAM ersetzt. */
export interface VoiceStore {
  settings(): Promise<VoiceSettings | null>;
  customerPhones(): Promise<PhoneRow[]>;
  /** Freigegebene Anrede eines Kunden; null ohne aktive (nicht widerrufene) Freigabe. */
  greetingConsent?(tenantId: string, customerId: string): Promise<GreetingName | null>;
  /** Ein anderes echtes Gespräch desselben eindeutig erkannten Kunden beim Hauptagenten. */
  previousCustomerCall?(tenantId: string, customerId: string, agentId: string, conversationId: string): Promise<boolean>;
  recordLookup(e: { tenant_id: string; conversation_id: string; agent_id: string; lookup_status: string; matched_customer_id: string | null; is_test: boolean; caller_phone_e164?: string | null }): Promise<void>;
  rateLimited(bucket: string, max: number, windowSeconds: number): Promise<boolean>;
  findCallback(tenantId: string, key: string): Promise<{ id: string } | null>;
  fillCallbackName?(tenantId: string, key: string, conversationId: string, phone: string, isTest: boolean, name: string): Promise<boolean>;
  insertCallback(row: CallbackInsert): Promise<{ id: string } | 'duplicate'>;
  summaryReceived(tenantId: string, conversationId: string): Promise<boolean>;
  saveSummary(e: { tenant_id: string; conversation_id: string; agent_id: string; summary: string | null; call_successful: string | null; duration_seconds: number | null; purge_after: string; is_test: boolean }): Promise<void>;
  purgeExpired(nowIso: string): Promise<void>;
}

export const SETTINGS_COLUMNS = 'tenant_id,mode,lookup_enabled,callback_enabled,summary_enabled,expected_agent_id,summary_retention_days';

export function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** ALIX LASERS Deutschland ist der einzige Mandant des Moduls. */
export async function germanTenant(admin: any): Promise<{ id: string; code: string; zoho_source_system: string | null }> {
  const { data, error } = await admin.from('tenants').select('id,code,zoho_source_system').eq('code', 'DE').eq('is_active', true).maybeSingle();
  if (error || !data) throw new Error('tenant_unavailable');
  return data;
}

export function supabaseStore(admin: any = serviceClient()): VoiceStore {
  const must = <T>(r: { data: T; error: unknown }): T => { if (r.error) throw new Error('database_unavailable'); return r.data; };
  return {
    async settings() {
      const tenant = await germanTenant(admin);
      return must(await admin.from('voice_connect_settings').select(SETTINGS_COLUMNS).eq('tenant_id', tenant.id).maybeSingle());
    },
    async customerPhones() {
      const tenant = await germanTenant(admin);
      const rows: PhoneRow[] = [];
      for (let from = 0; ; from += 1000) {
        const page = must(await admin.from('customers').select('id,phone,source_system,contact_tenant_id').not('phone', 'is', null)
          .order('id').range(from, from + 999)) as any[];
        for (const r of page) if (tenantForSource([tenant], r.source_system) && (!r.contact_tenant_id || r.contact_tenant_id === tenant.id)) rows.push({ id: r.id, phone: r.phone });
        if (page.length < 1000) return rows;
      }
    },
    async greetingConsent(tenantId, customerId) {
      return must(await admin.from('voice_greeting_consents').select('salutation,first_name,last_name')
        .eq('tenant_id', tenantId).eq('customer_id', customerId).is('revoked_at', null).maybeSingle()) ?? null;
    },
    async previousCustomerCall(tenantId, customerId, agentId, conversationId) {
      const rows = must(await admin.from('voice_call_events').select('id')
        .eq('tenant_id', tenantId).eq('matched_customer_id', customerId).eq('agent_id', agentId)
        .eq('lookup_status', 'known').eq('is_test', false).neq('conversation_id', conversationId).limit(1)) as any[];
      return rows.length > 0;
    },
    async recordLookup(e) {
      must(await admin.from('voice_call_events').upsert({ ...e, lookup_at: new Date().toISOString() }, { onConflict: 'tenant_id,conversation_id' }));
    },
    async rateLimited(bucket, max, windowSeconds) {
      return must(await admin.rpc('check_rate_limit', { _bucket: bucket, _max: max, _window_seconds: windowSeconds })) === true;
    },
    async findCallback(tenantId, key) {
      return must(await admin.from('voice_callback_requests').select('id').eq('tenant_id', tenantId).eq('idempotency_key', key).maybeSingle());
    },
    async fillCallbackName(tenantId, key, conversationId, phone, isTest, name) {
      const scope = () => admin.from('voice_callback_requests').select('id,history,updated_at')
        .eq('tenant_id', tenantId).eq('idempotency_key', key).eq('conversation_id', conversationId)
        .eq('phone_e164', phone).eq('is_test', isTest).is('caller_name', null).maybeSingle();
      // Bei paralleler Mitarbeiterbearbeitung begrenzt neu lesen, nie einen Verlauf überschreiben.
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = must(await scope()) as any;
        if (!row) return false;
        const history = [...(Array.isArray(row.history) ? row.history : []), {
          at: new Date().toISOString(), by: 'voice-agent', by_name: 'Sprachassistent',
          action: 'name_ergaenzt', from: null, to: null,
        }];
        const rows = must(await admin.from('voice_callback_requests').update({ caller_name: name, history })
          .eq('id', row.id).eq('tenant_id', tenantId).eq('idempotency_key', key).eq('conversation_id', conversationId)
          .eq('phone_e164', phone).eq('is_test', isTest).eq('updated_at', row.updated_at)
          .is('caller_name', null).select('id')) as any[];
        if (rows.length === 1) return true;
      }
      throw new Error('callback_concurrent_change');
    },
    async insertCallback(row) {
      const { data, error } = await admin.from('voice_callback_requests').insert(row).select('id').single();
      if (error?.code === '23505') return 'duplicate';
      if (error) throw new Error('database_unavailable');
      return data;
    },
    async summaryReceived(tenantId, conversationId) {
      const row = must(await admin.from('voice_call_events').select('summary_received_at').eq('tenant_id', tenantId).eq('conversation_id', conversationId).maybeSingle()) as any;
      return !!row?.summary_received_at;
    },
    async saveSummary(e) {
      must(await admin.from('voice_call_events').upsert({ ...e, summary_received_at: new Date().toISOString() }, { onConflict: 'tenant_id,conversation_id' }));
    },
    async purgeExpired(nowIso) {
      must(await admin.from('voice_call_events').delete().lt('purge_after', nowIso));
    },
  };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

/** Die erwartete Agent-Kennung muss hinterlegt sein und exakt passen. */
export function agentAllowed(settings: VoiceSettings, agentId: string): boolean {
  return !!settings.expected_agent_id && settings.expected_agent_id === agentId;
}
