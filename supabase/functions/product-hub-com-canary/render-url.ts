// This legacy COM render diagnostic must never become a general outbound proxy.
const ORIGINS = new Set(['https://www.alix-lasers.com', 'https://alix-lasers.com']);
const PATHS = new Set(['geraete', 'produkte', 'products']);

export function validateRenderUrl(raw: unknown, slug: string): URL {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('Ungültige COM-Produktadresse');
  const url = new URL(raw);
  const segments = url.pathname.split('/').filter(Boolean);
  if (!ORIGINS.has(url.origin) || url.username || url.password || url.search || url.hash ||
      segments.length !== 2 || !PATHS.has(segments[0]) || segments[1] !== slug) {
    throw new Error('Nur die COM-Produktseite des geprüften Geräts ist erlaubt');
  }
  return url;
}

export async function fetchRenderPage(raw: string, slug: string, userAgent: string,
  fetcher: typeof fetch = fetch): Promise<Response> {
  let url = validateRenderUrl(raw, slug);
  const signal = AbortSignal.timeout(10_000);
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetcher(url, { redirect: 'manual', signal, headers: { 'User-Agent': userAgent } });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || hop === 3) throw new Error('COM-Weiterleitung nicht prüfbar');
    // Revalidate every destination BEFORE contacting it, never follow automatically.
    url = validateRenderUrl(new URL(location, url).href, slug);
  }
  throw new Error('Zu viele COM-Weiterleitungen');
}