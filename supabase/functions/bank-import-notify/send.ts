import { RECIPIENT } from './rules.ts';

/** Only this adapter can contact the provider; tests inject a fully intercepted transport. */
export async function sendReview(
  id: string, text: string, gatewayKey: string, connectionKey: string,
  transport: typeof fetch = fetch,
) {
  const response = await transport('https://connector-gateway.lovable.dev/resend/emails', {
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
  return { accepted: typeof body?.id === 'string' && body.id.trim().length > 0, status: response.status,
    providerId: typeof body?.id === 'string' ? body.id : undefined };
}