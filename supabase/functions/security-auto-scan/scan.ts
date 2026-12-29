// Reine Prüflogik des Sicherheits-Scans. Liest ausschließlich über den übergebenen Speicher;
// ändert weder Benutzerkonten, Faktoren noch Sitzungen.

export const PRIVILEGED_ROLES = ['Super Admin', 'Admin', 'Finance', 'Order', 'QM'] as const;

/**
 * Private Buckets, die laut Quellcode absichtlich ohne Zugriffsregel bleiben: Zugriff ausschließlich
 * über geprüfte Dienste (kurzlebige signierte Links). Ohne Regel verweigert die Ablage angemeldeten
 * Nutzern jeden direkten Zugriff; eine zusätzliche Regel würde den Zugriff nur erweitern.
 * Jeder Eintrag braucht eine Quellcode-Prüfung der Dienste, die den Bucket nutzen.
 */
export const SERVICE_ONLY_BUCKETS: ReadonlySet<string> = new Set(['last-offer-docs']);

const OPEN_POLICY_ALLOWLIST = new Set<string>([
  'public.ticket_departments.ticket_departments read authenticated',
  'public.ticket_sla_settings.ticket_sla_settings_select_auth',
]);

export interface Finding { category: string; target: string; severity: string; title: string; detail: string; recommendation: string; status: string }
export interface StoredFinding { id: string; category: string; target: string; title: string; status: string }
export interface PrivilegedUser { user_id: string; role: string; email?: string | null }
type Read<T> = { data: T[] | null; error: unknown };

export interface ScanStore {
  view(name: string): Promise<Read<any>>;
  privileged(): Promise<Read<PrivilegedUser>>;
  /** true nur bei bestätigtem zweiten Faktor; wirft, wenn der Stand nicht lesbar ist. */
  verifiedMfa(userId: string): Promise<boolean>;
  /** Alle nicht geschlossenen Befunde; wirft bei Lesefehler. */
  openFindings(): Promise<StoredFinding[]>;
  resolve(ids: string[]): Promise<void>;
  insert(finding: Finding): Promise<void>;
  marker(count: number, runAt: string, incomplete: string[]): Promise<void>;
}

/** Ein Faktor zählt nur bestätigt: Authenticator mit Status „verified“ oder aktivierter, bestätigter SMS-Faktor. */
export function hasVerifiedMfa(
  factors: readonly { status?: string | null }[] | null | undefined,
  sms: { enabled?: boolean | null; verified_at?: string | null } | null | undefined,
): boolean {
  if ((factors ?? []).some((f) => f?.status === 'verified')) return true;
  return sms?.enabled === true && typeof sms.verified_at === 'string' && sms.verified_at.length > 0;
}

export function mfaFinding(u: PrivilegedUser): Finding {
  return {
    category: 'mfa', target: `user:${u.user_id}`, severity: 'high', title: `MFA fehlt: ${u.role}`,
    detail: `${u.email ?? u.user_id} hat die privilegierte Rolle "${u.role}" ohne bestätigte Zwei-Faktor-Authentifizierung.`,
    recommendation: 'MFA-Enrollment im Benutzerprofil erzwingen.', status: 'open',
  };
}

export function bucketFindings(rows: readonly { id: string; status: string }[]): Finding[] {
  return rows.filter((b) => b.status === 'no_policies' && !SERVICE_ONLY_BUCKETS.has(b.id)).map((b) => ({
    category: 'storage', target: `bucket:${b.id}`, severity: 'high', title: 'Bucket ohne Zugriffsregeln',
    detail: `Privater Bucket "${b.id}" hat keine Regel mit bucket_id-Filter auf storage.objects. Direkter Zugriff angemeldeter Nutzer ist damit verweigert; bitte bestätigen, dass ausschließlich geprüfte Dienste zugreifen sollen.`,
    recommendation: 'Entweder als reinen Dienst-Bucket bestätigen oder restriktive Regeln (SELECT/INSERT/UPDATE/DELETE) mit bucket_id-Filter definieren.',
    status: 'open',
  }));
}

const key = (f: { category: string; target: string; title: string }) => `${f.category}\u0000${f.target}\u0000${f.title}`;

/** Erkennt ausschließlich vom Scan selbst erzeugte Befunde; von Hand angelegte bleiben unberührt. */
export function isScannerFinding(f: { category: string; target: string; title: string }): boolean {
  switch (f.category) {
    case 'rls': return f.title === 'Tabelle ohne RLS' || f.title === 'Zu offene Policy';
    case 'storage': return f.target.startsWith('bucket:') && (f.title === 'Öffentlicher Storage-Bucket' || f.title === 'Bucket ohne Zugriffsregeln');
    case 'functions': return f.title === 'Function ohne search_path';
    case 'mfa': return f.target.startsWith('user:') && f.title.startsWith('MFA fehlt: ');
    case 'session': return f.target === 'login_sessions' && /^\d+ veraltete Sessions aktiv$/.test(f.title);
    default: return false;
  }
}

/**
 * Gleicht gespeicherte Befunde mit dem aktuellen Lauf ab. Geschlossen wird nur, was der Scan selbst
 * erzeugt hat, was jetzt nicht mehr gemeldet wird und dessen Bereich vollständig geprüft werden konnte.
 */
export function reconcile(existing: readonly StoredFinding[], findings: readonly Finding[], incomplete: ReadonlySet<string>) {
  const open = existing.filter((e) => e.status !== 'resolved');
  const current = new Set(findings.map(key));
  const known = new Set(open.map(key));
  const seen = new Set<string>();
  const insert = findings.filter((f) => {
    const k = key(f);
    if (incomplete.has(f.category) || known.has(k) || seen.has(k)) return false;
    seen.add(k); return true;
  });
  const resolveIds = open.filter((e) => isScannerFinding(e) && !incomplete.has(e.category) && !current.has(key(e))).map((e) => e.id);
  return { insert, resolveIds };
}

export async function runScan(store: ScanStore, now: () => Date = () => new Date()) {
  const findings: Finding[] = [];
  const incomplete = new Set<string>();
  const rows = async (name: string, category: string): Promise<any[]> => {
    try {
      const { data, error } = await store.view(name);
      if (error || !Array.isArray(data)) { incomplete.add(category); return []; }
      return data;
    } catch { incomplete.add(category); return []; }
  };

  for (const t of await rows('security_scan_tables_without_rls', 'rls')) findings.push({
    category: 'rls', target: `${t.schemaname}.${t.tablename}`, severity: 'high', title: 'Tabelle ohne RLS',
    detail: 'Row-Level-Security ist auf dieser Tabelle nicht aktiviert.',
    recommendation: 'ALTER TABLE ... ENABLE ROW LEVEL SECURITY + Policies definieren.', status: 'open',
  });
  for (const p of await rows('security_scan_open_policies', 'rls')) {
    const target = `${p.schemaname}.${p.tablename}.${p.policyname}`;
    if (OPEN_POLICY_ALLOWLIST.has(target)) continue;
    findings.push({
      category: 'rls', target, severity: 'medium', title: 'Zu offene Policy',
      detail: `Policy erlaubt jedem authenticated Nutzer Zugriff (USING true) – cmd=${p.cmd}.`,
      recommendation: 'Policy an konkrete Rolle/Owner-Bedingung koppeln.', status: 'open',
    });
  }
  // Öffentliche Buckets werden immer gemeldet, auch wenn sie als Dienst-Bucket geführt sind.
  for (const b of await rows('security_scan_public_buckets', 'storage')) findings.push({
    category: 'storage', target: `bucket:${b.id}`, severity: 'high', title: 'Öffentlicher Storage-Bucket',
    detail: `Bucket "${b.id}" ist als public markiert.`,
    recommendation: 'Bucket auf privat setzen und signierte URLs verwenden.', status: 'open',
  });
  for (const f of await rows('security_scan_functions_no_searchpath', 'functions')) findings.push({
    category: 'functions', target: `public.${f.proname}(${f.args})`, severity: 'medium', title: 'Function ohne search_path',
    detail: 'SECURITY DEFINER Funktion ohne SET search_path.',
    recommendation: 'ALTER FUNCTION ... SET search_path = public.', status: 'open',
  });
  findings.push(...bucketFindings(await rows('security_scan_bucket_audit', 'storage')));

  // Privilegierte Rollen ohne bestätigten zweiten Faktor. Unlesbarer Stand gilt nie als geschützt
  // und schließt keinen alten Befund.
  try {
    const { data, error } = await store.privileged();
    if (error || !Array.isArray(data)) incomplete.add('mfa');
    else {
      const verified = new Map<string, boolean>();
      for (const u of data) {
        if (!u?.user_id || !u.role) continue;
        if (!verified.has(u.user_id)) verified.set(u.user_id, await store.verifiedMfa(u.user_id));
        if (!verified.get(u.user_id)) findings.push(mfaFinding(u));
      }
    }
  } catch { incomplete.add('mfa'); }

  const stale = await rows('security_scan_stale_sessions', 'session');
  if (stale.length > 0) findings.push({
    category: 'session', target: 'login_sessions', severity: 'medium', title: `${stale.length} veraltete Sessions aktiv`,
    detail: `Es gibt ${stale.length} Login-Sessions älter als 30 Tage, die noch als aktiv markiert sind.`,
    recommendation: 'Sessions älter als X Tage automatisch invalidieren (Cron auf login_sessions).', status: 'open',
  });

  const runAt = now().toISOString();
  const plan = reconcile(await store.openFindings(), findings, incomplete);
  await store.marker(findings.length, runAt, [...incomplete]);
  for (const f of plan.insert) await store.insert(f);
  if (plan.resolveIds.length) await store.resolve(plan.resolveIds);
  return { ok: true, count: findings.length, ranAt: runAt, inserted: plan.insert.length, resolved: plan.resolveIds.length, incomplete: [...incomplete] };
}
