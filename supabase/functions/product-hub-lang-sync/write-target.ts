// Server-held write keys may only travel to the site they belong to.
const WRITE_TARGETS: Record<string, string[]> = {
  COM_PRODUCT_HUB_WRITE_KEY: ["www.alix-lasers.com", "alix-lasers.com"],
};

export function writeTargetAllowed(endpoint: unknown, secretName: unknown): boolean {
  if (typeof endpoint !== "string" || typeof secretName !== "string") return false;
  const hosts = Object.hasOwn(WRITE_TARGETS, secretName) ? WRITE_TARGETS[secretName] : null;
  if (!hosts) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && hosts.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}
