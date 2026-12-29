// Lokale, deterministische Briefvorlage für PDF-Tests: kein Netzwerk, keine echte Vorlage.
// Nur die eine im Dienst festgelegte Vorlagenadresse wird beantwortet; jede andere Anfrage schlägt fehl.
export const TEMPLATE_URL = 'https://alixwork.de/__l5e/assets-v1/bd6a7a37-f311-4e47-8d59-177f546680e8/kontoauszug-vorlage.png';
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export function installLocalTemplate(mode: 'ok' | 'unavailable' | 'offline' = 'ok') {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    calls.push(`${request.method} ${request.url}`);
    if (request.method !== 'GET' || request.url !== TEMPLATE_URL) return Promise.reject(new Error(`Unerwarteter Netzwerkzugriff im PDF-Test: ${request.url}`));
    if (mode === 'offline') return Promise.reject(new TypeError('offline'));
    if (mode === 'unavailable') return Promise.resolve(new Response('nicht verfügbar', { status: 503 }));
    return Promise.resolve(new Response(Uint8Array.from(atob(PIXEL), (c) => c.charCodeAt(0)), { status: 200, headers: { 'content-type': 'image/png' } }));
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}
