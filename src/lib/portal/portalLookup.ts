/** Two-step customer portal lookup: order data → e-mail code → status payload. */
export type PortalCreds = { order_number: string; zip: string; email: string };
export type PortalLookupResult =
  | { kind: 'ok'; data: any }
  | { kind: 'code'; challenge: string; emailHint: string }
  | { kind: 'error'; reason: 'not_found' | 'invalid_code' | 'rate_limited' | 'code_send_failed' | 'network' };

export async function portalLookup(creds: PortalCreds, verification?: { code: string; challenge: string }): Promise<PortalLookupResult> {
  const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  try {
    const res = await fetch(`https://${projectId}.supabase.co/functions/v1/customer-portal-lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      body: JSON.stringify({
        order_number: creds.order_number.trim(), zip: creds.zip.trim(), email: creds.email.trim(),
        ...(verification ? { code: verification.code.trim(), challenge: verification.challenge } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.ok && data.step === 'code_required' && typeof data.challenge === 'string') {
      return { kind: 'code', challenge: data.challenge, emailHint: String(data.email_hint ?? '') };
    }
    if (data?.ok && verification) return { kind: 'ok', data };
    const reason = data?.error;
    if (reason === 'invalid_code' || reason === 'rate_limited' || reason === 'code_send_failed') return { kind: 'error', reason };
    return { kind: 'error', reason: res.ok || res.status === 400 ? 'not_found' : 'network' };
  } catch {
    return { kind: 'error', reason: 'network' };
  }
}

export function portalErrorText(reason: Extract<PortalLookupResult, { kind: 'error' }>['reason']): string {
  switch (reason) {
    case 'invalid_code': return 'Der Code ist falsch oder abgelaufen. Bitte prüfen Sie ihn oder fordern Sie einen neuen Code an.';
    case 'rate_limited': return 'Zu viele Versuche. Bitte warten Sie einige Minuten und versuchen Sie es erneut.';
    case 'code_send_failed': return 'Der Bestätigungscode konnte nicht gesendet werden. Bitte versuchen Sie es später erneut.';
    case 'network': return 'Verbindung fehlgeschlagen. Bitte versuchen Sie es erneut.';
    default: return 'Die eingegebenen Daten konnten keiner Bestellung zugeordnet werden. Bitte prüfen Sie Ihre Angaben oder kontaktieren Sie unseren Support.';
  }
}
