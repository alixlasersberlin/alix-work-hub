export function webhookTargetAllowed(target: string, approved: string): boolean {
  try {
    const u = new URL(target);
    if (u.protocol !== 'https:' || u.username || u.password || u.hash) return false;
    return approved.split(',').map(s => s.trim()).filter(Boolean).includes(u.toString());
  } catch { return false; }
}
