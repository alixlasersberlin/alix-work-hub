import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireProcessAccess } from '../_shared/process-access.ts';
import { hasVerifiedMfa, PRIVILEGED_ROLES, runScan, type ScanStore, type StoredFinding } from './scan.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const access = await requireProcessAccess(req, corsHeaders, ['Super Admin']);
  if ('response' in access) return access.response;

  const supabase: any = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const PAGE = 1000;

  const store: ScanStore = {
    view: (name) => supabase.from(name).select('*'),
    // Nur lesend: Rollen, bestätigte Faktoren und SMS-Faktor. Konten, Faktoren und Sitzungen bleiben unverändert.
    privileged: async () => {
      const out: { user_id: string; role: string; email: string | null }[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('user_roles').select('user_id, roles!inner(name)')
          .in('roles.name', [...PRIVILEGED_ROLES]).order('user_id').range(from, from + PAGE - 1);
        if (error || !Array.isArray(data)) return { data: null, error: error ?? new Error('unreadable') };
        for (const r of data) if (r?.user_id && r?.roles?.name) out.push({ user_id: r.user_id, role: r.roles.name, email: null });
        if (data.length < PAGE) break;
      }
      const ids = [...new Set(out.map((u) => u.user_id))];
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await supabase.from('user_profiles').select('id, email').in('id', ids.slice(i, i + 100));
        if (error) return { data: null, error };
        for (const p of data ?? []) for (const u of out) if (u.user_id === p.id) u.email = p.email ?? null;
      }
      return { data: out, error: null };
    },
    verifiedMfa: async (userId) => {
      const { data, error } = await supabase.auth.admin.mfa.listFactors({ userId });
      if (error) throw error;
      const sms = await supabase.from('mfa_sms_factors').select('enabled, verified_at').eq('user_id', userId).maybeSingle();
      if (sms.error) throw sms.error;
      return hasVerifiedMfa(data?.factors ?? [], sms.data);
    },
    openFindings: async () => {
      const out: StoredFinding[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('security_audit_findings').select('id, category, target, title, status')
          .neq('status', 'resolved').neq('category', 'auto-scan-marker').order('id').range(from, from + PAGE - 1);
        if (error || !Array.isArray(data)) throw error ?? new Error('unreadable');
        out.push(...data);
        if (data.length < PAGE) break;
      }
      return out;
    },
    resolve: async (ids) => {
      for (let i = 0; i < ids.length; i += 100) {
        const { error } = await supabase.from('security_audit_findings').update({ status: 'resolved' }).in('id', ids.slice(i, i + 100)).neq('status', 'resolved');
        if (error) throw error;
      }
    },
    insert: async (finding) => {
      const { error } = await supabase.from('security_audit_findings').insert(finding);
      if (error) throw error;
    },
    marker: async (count, runAt, incomplete) => {
      await supabase.from('security_audit_findings').update({ status: 'resolved' }).eq('category', 'auto-scan-marker');
      await supabase.from('security_audit_findings').insert({
        category: 'auto-scan-marker', target: 'scheduler', severity: 'info', title: `Auto-Scan Lauf ${runAt}`,
        detail: `${count} potentielle Findings gefunden.${incomplete.length ? ` Nicht vollständig prüfbar: ${incomplete.join(', ')}.` : ''}`,
        recommendation: 'Details siehe Auto-Review Liste.', status: 'resolved',
      });
    },
  };

  try {
    return new Response(JSON.stringify(await runScan(store)), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch {
    console.error('security-auto-scan: findings could not be reconciled');
    return new Response(JSON.stringify({ ok: false, error: 'Scan konnte nicht abgeschlossen werden. Es wurde kein Befund geschlossen.' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
