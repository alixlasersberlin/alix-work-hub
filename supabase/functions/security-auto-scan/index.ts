import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireProcessAccess } from '../_shared/process-access.ts';
import { runScan, type ScanStore } from './scan.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const access = await requireProcessAccess(req, corsHeaders, ['Super Admin']);
  if ('response' in access) return access.response;

  const supabase: any = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  // Nur lesend bis auf das Anlegen neuer Befunde und des Laufvermerks. Kein Befund wird geändert oder
  // geschlossen; Konten, Faktoren und Sitzungen werden weder gelesen noch verändert.
  const store: ScanStore = {
    viewPage: (view, from, to) => {
      let query = supabase.from(view.name).select('*');
      for (const column of view.order) query = query.order(column, { ascending: true });
      return query.range(from, to);
    },
    findingsPage: (from, to) => supabase.from('security_audit_findings').select('id, category, target, title, status')
      .neq('status', 'resolved').neq('category', 'auto-scan-marker').order('id', { ascending: true }).range(from, to),
    insert: async (finding) => {
      const { error } = await supabase.from('security_audit_findings').insert(finding);
      if (error) throw error;
    },
    marker: async ({ count, runAt, incomplete }) => {
      const { error } = await supabase.from('security_audit_findings').insert({
        category: 'auto-scan-marker', target: 'scheduler', severity: 'info',
        title: `Auto-Scan Lauf ${runAt}${incomplete.length ? ' (unvollständig)' : ''}`,
        detail: `${count} potentielle Findings gefunden.${incomplete.length ? ` Nicht vollständig prüfbar: ${incomplete.join(', ')}. Keine Entwarnung für diese Bereiche.` : ''}`,
        recommendation: 'Details siehe Auto-Review Liste.', status: 'resolved',
      });
      if (error) throw error;
    },
  };

  try {
    const result = await runScan(store);
    if (result.complete) return json(result, 200);
    console.error('security-auto-scan: incomplete', result.incomplete.join(','), result.insertFailed, result.markerSaved);
    return json({ ...result, error: 'Scan unvollständig: nicht alle Bereiche konnten geprüft oder gespeichert werden. Keine Entwarnung; es wurde kein Befund geschlossen.' }, 503);
  } catch {
    console.error('security-auto-scan: scan failed');
    return json({ ok: false, complete: false, error: 'Scan konnte nicht abgeschlossen werden. Es wurde kein Befund geschlossen.' }, 500);
  }
});
