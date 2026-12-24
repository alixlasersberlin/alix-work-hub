import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { requireA5SuperAdmin } from '../_shared/a5-access.ts';

const Reset = z.object({ user_id: z.string().uuid(), new_password: z.string().min(8), require_reset: z.boolean().optional().default(false) }).strict();
const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

export async function handleResetPassword(req: Request, authorize = requireA5SuperAdmin) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const access = await authorize(req, corsHeaders);
    if ('response' in access) return access.response;
    const parsed = Reset.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Ungültige Passwortangaben', fields: parsed.error.flatten() }, 400);
    const { user_id, new_password, require_reset } = parsed.data;
    const { admin, user } = access;
    const { error } = await admin.auth.admin.updateUserById(user_id, { password: new_password });
    if (error) return json({ error: /weak|pwned|compromis|leaked/i.test(error.message || '')
      ? 'Das Passwort ist zu schwach oder wurde in bekannten Datenlecks gefunden. Bitte wähle ein längeres Passwort mit Groß-/Kleinbuchstaben, Zahlen und Sonderzeichen.'
      : 'Das Passwort konnte nicht geändert werden.' });
    const { error: profileError } = await admin.from('user_profiles').update({ password_reset_required: require_reset }).eq('id', user_id);
    const { error: auditError } = await admin.from('audit_logs').insert({ user_id: user.id, action: 'user_password_reset', module: 'user_management', record_id: user_id, details: { require_reset } });
    if (profileError || auditError) return json({ error: 'Passwort geändert, aber Nachbearbeitung unvollständig. Nicht erneut senden.' }, 500);
    return json({ success: true });
  } catch {
    return json({ error: 'Internal server error' }, 500);
  }
}