// Strict outbound URL policy for caller-supplied destinations (SSRF guard).
// Fails closed: unresolvable hosts, IP literals in private/reserved ranges,
// IPv4-mapped IPv6, credentials in URLs and non-default ports are rejected.

export function ipv4Bytes(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const b = m.slice(1).map(Number);
  return b.every((n) => n >= 0 && n <= 255) ? b : null;
}

export function isPrivateIPv4(ip: string): boolean {
  const b = ipv4Bytes(ip);
  if (!b) return false;
  return b[0] === 10 || b[0] === 127 || b[0] === 0 ||
    (b[0] === 172 && b[1] >= 16 && b[1] <= 31) ||
    (b[0] === 192 && b[1] === 168) ||
    (b[0] === 169 && b[1] === 254) ||
    (b[0] === 100 && b[1] >= 64 && b[1] <= 127) ||
    (b[0] === 192 && b[1] === 0 && (b[2] === 0 || b[2] === 2)) ||
    (b[0] === 198 && (b[1] === 18 || b[1] === 19)) ||
    (b[0] === 198 && b[1] === 51 && b[2] === 100) ||
    (b[0] === 203 && b[1] === 0 && b[2] === 113) ||
    b[0] >= 224;
}

export function isPrivateIPv6(ip: string): boolean {
  const h = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === '::' || h === '::1') return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (mapped) return true; // never allow IPv4-mapped literals
  if (/^::ffff:/.test(h) || /^64:ff9b:/.test(h)) return true;
  return /^(fe[89ab]|fc|fd|ff)/.test(h);
}

export function staticUrlProblem(raw: unknown, protocols: string[] = ['https:']): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return 'invalid url';
  let u: URL;
  try { u = new URL(raw); } catch { return 'invalid url'; }
  if (!protocols.includes(u.protocol)) return 'protocol not allowed';
  if (u.username || u.password) return 'credentials not allowed';
  if (u.port && !['80', '443'].includes(u.port)) return 'port not allowed';
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') ||
    host.endsWith('.local') || host === 'metadata.google.internal' || host === 'metadata.goog') return 'host not allowed';
  if (host.startsWith('[') || host.includes(':')) return isPrivateIPv6(host) ? 'host not allowed' : null;
  if (ipv4Bytes(host)) return isPrivateIPv4(host) ? 'host not allowed' : null;
  if (/^\d+$/.test(host) || /^0x/i.test(host)) return 'host not allowed';
  if (!host.includes('.')) return 'host not allowed';
  return null;
}

type Resolver = (host: string, type: 'A' | 'AAAA') => Promise<string[]>;
const denoResolver: Resolver = (host, type) => (Deno as any).resolveDns(host, type);

/** Throws when the URL may reach internal infrastructure. */
export async function assertPublicUrl(raw: string, protocols: string[] = ['https:'], resolve: Resolver = denoResolver): Promise<URL> {
  const problem = staticUrlProblem(raw, protocols);
  if (problem) throw new Error(problem);
  const u = new URL(raw);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (ipv4Bytes(host) || host.includes(':')) return u;
  const a = await resolve(host, 'A').catch(() => [] as string[]);
  const aaaa = await resolve(host, 'AAAA').catch(() => [] as string[]);
  if (!a.length && !aaaa.length) throw new Error('host not resolvable');
  if (a.some(isPrivateIPv4) || aaaa.some(isPrivateIPv6)) throw new Error('host not allowed');
  return u;
}
