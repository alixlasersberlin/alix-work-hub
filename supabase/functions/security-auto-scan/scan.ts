// Reine Prüflogik des Sicherheits-Scans. Liest ausschließlich über den übergebenen Speicher und legt
// nur neue Befunde an. Der Scan schließt und ändert keinen gespeicherten Befund und berührt weder
// Benutzerkonten, Faktoren noch Sitzungen.

export const PRIVILEGED_ROLES = ['Super Admin', 'Admin', 'Finance', 'Order', 'QM'] as const;
export const PAGE_SIZE = 1000;
/** Obergrenze je Quelle; wird sie erreicht, gilt die Quelle als unvollständig gelesen. */
export const MAX_ROWS = 50_000;

/**
 * Vertrag der gelesenen Prüfsichten: Name, Bereich und stabile Sortierung für das seitenweise Lesen.
 * MFA: `security_scan_privileged_no_mfa` und `security_scan_mfa_coverage` sind die kanonische Audit-Sicht
 * für bestätigte native ALIXWORK-Authenticator-Faktoren; dieselben Sichten zeigt das Security Center.
 * Der Scan leitet den MFA-Stand aus keiner anderen Quelle ab (kein Faktorstatus der Anmeldung, keine
 * Alix-ID, keine SMS-Tabelle).
 */
export const VIEWS = {
  tablesWithoutRls: { name: 'security_scan_tables_without_rls', category: 'rls', order: ['schemaname', 'tablename'] },
  openPolicies: { name: 'security_scan_open_policies', category: 'rls', order: ['schemaname', 'tablename', 'policyname', 'cmd'] },
  publicBuckets: { name: 'security_scan_public_buckets', category: 'storage', order: ['id'] },
  bucketAudit: { name: 'security_scan_bucket_audit', category: 'storage', order: ['id'] },
  functionsNoSearchPath: { name: 'security_scan_functions_no_searchpath', category: 'functions', order: ['proname', 'args'] },
  privilegedNoMfa: { name: 'security_scan_privileged_no_mfa', category: 'mfa', order: ['user_id', 'role'] },
  mfaCoverage: { name: 'security_scan_mfa_coverage', category: 'mfa', order: ['role'] },
  staleSessions: { name: 'security_scan_stale_sessions', category: 'session', order: ['created_at', 'user_id', 'expires_at'] },
} as const;
export type ViewSpec = { readonly name: string; readonly category: string; readonly order: readonly string[] };

const OPEN_POLICY_ALLOWLIST = new Set<string>([
  'public.ticket_departments.ticket_departments read authenticated',
  'public.ticket_sla_settings.ticket_sla_settings_select_auth',
]);

export interface Finding { category: string; target: string; severity: string; title: string; detail: string; recommendation: string; status: string }
export interface StoredFinding { id: string; category: string; target: string; title: string; status: string }
type Read<T> = { data: T[] | null; error: unknown };

export interface ScanStore {
  /** Eine Seite einer Prüfsicht in der angegebenen stabilen Sortierung (from/to einschließlich). */
  viewPage(view: ViewSpec, from: number, to: number): Promise<Read<any>>;
  /** Eine Seite aller nicht geschlossenen Befunde, nach id sortiert. Nur zum Vermeiden von Dubletten. */
  findingsPage(from: number, to: number): Promise<Read<StoredFinding>>;
  /** Wirft, wenn der Befund nicht sicher gespeichert wurde. */
  insert(finding: Finding): Promise<void>;
  /** Wirft, wenn der Laufvermerk nicht sicher gespeichert wurde. */
  marker(note: { count: number; runAt: string; incomplete: string[] }): Promise<void>;
}

/** Liest alle Seiten; `complete` ist nur wahr, wenn jede Seite lesbar war und die Obergrenze nicht erreicht wurde. */
export async function readAll<T>(page: (from: number, to: number) => Promise<Read<T>>): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  try {
    for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
      const { data, error } = await page(from, from + PAGE_SIZE - 1);
      if (error || !Array.isArray(data)) return { rows, complete: false };
      rows.push(...data);
      if (data.length < PAGE_SIZE) return { rows, complete: true };
    }
  } catch { return { rows, complete: false }; }
  return { rows, complete: false };
}

const publicBucket = (id: string): Finding => ({
  category: 'storage', target: `bucket:${id}`, severity: 'high', title: 'Öffentlicher Storage-Bucket',
  detail: `Bucket "${id}" ist als public markiert.`,
  recommendation: 'Bucket auf privat setzen und signierte URLs verwenden.', status: 'open',
});

/**
 * Jeder öffentliche Bucket und jeder private Bucket ohne Regel ist ein Befund; es gibt keine Ausnahme
 * anhand des Bucket-Namens. `unknown` zählt Zeilen, die nicht eingeordnet werden konnten.
 */
export function bucketFindings(rows: readonly { id?: string | null; status?: string | null }[]): { findings: Finding[]; unknown: number } {
  const findings: Finding[] = []; let unknown = 0;
  for (const b of rows) {
    if (typeof b?.id !== 'string' || !b.id) { unknown++; continue; }
    if (b.status === 'public') findings.push(publicBucket(b.id));
    else if (b.status === 'no_policies') findings.push({
      category: 'storage', target: `bucket:${b.id}`, severity: 'high', title: 'Bucket ohne Zugriffsregeln',
      detail: `Privater Bucket "${b.id}" hat keine Regel mit bucket_id-Filter auf storage.objects. Ob der Zugriff damit wie beabsichtigt begrenzt ist, lässt sich aus dem Fehlen einer Regel nicht ableiten und muss geprüft werden.`,
      recommendation: 'Prüfen, wer zugreifen soll. Für einen reinen Dienst-Bucket eine ausdrückliche restriktive Regel hinterlegen (kein direkter Zugriff für angemeldete oder anonyme Nutzer); sonst eng begrenzte Regeln mit bucket_id-Filter je Aktion definieren. Keine öffentliche Freigabe.',
      status: 'open',
    });
    else if (b.status !== 'ok') unknown++;
  }
  return { findings, unknown };
}

/**
 * MFA ausschließlich aus der kanonischen Audit-Sicht: Jede Zeile von `security_scan_privileged_no_mfa`
 * ist ein privilegiertes Konto ohne bestätigten nativen Authenticator-Faktor. `consistent` ist nur wahr,
 * wenn jede Zeile einordenbar ist und die Zählung je Rolle mit `security_scan_mfa_coverage` übereinstimmt.
 */
export function mfaFindings(
  noMfa: readonly { user_id?: string | null; role?: string | null; email?: string | null }[],
  coverage: readonly { role?: string | null; without_mfa?: number | string | null }[],
): { findings: Finding[]; consistent: boolean } {
  const findings: Finding[] = []; let consistent = true;
  const perRole = new Map<string, Set<string>>();
  for (const u of noMfa) {
    if (typeof u?.user_id !== 'string' || !u.user_id || !(PRIVILEGED_ROLES as readonly string[]).includes(u?.role ?? '')) { consistent = false; continue; }
    const role = u.role as string;
    const users = perRole.get(role) ?? new Set<string>();
    if (users.has(u.user_id)) continue;
    users.add(u.user_id); perRole.set(role, users);
    findings.push({
      category: 'mfa', target: `user:${u.user_id}`, severity: 'high', title: `MFA fehlt: ${role}`,
      detail: `${u.email ?? u.user_id} hat die privilegierte Rolle "${role}" ohne bestätigten Authenticator-Faktor laut Audit-Sicht.`,
      recommendation: 'MFA-Enrollment im Benutzerprofil erzwingen.', status: 'open',
    });
  }
  for (const role of PRIVILEGED_ROLES) {
    const rows = coverage.filter((c) => c?.role === role);
    const without = rows.length === 1 && rows[0].without_mfa != null && rows[0].without_mfa !== '' ? Number(rows[0].without_mfa) : NaN;
    if (!Number.isInteger(without) || without !== (perRole.get(role)?.size ?? 0)) consistent = false;
  }
  return { findings, consistent };
}

const key = (f: { category: string; target: string; title: string }) => `${f.category}\u0000${f.target}\u0000${f.title}`;

/** Neue Befunde ohne Dubletten zu bereits offenen. Gespeicherte Befunde werden nie verändert. */
export function newFindings(existing: readonly StoredFinding[], findings: readonly Finding[]): Finding[] {
  const known = new Set(existing.filter((e) => e.status !== 'resolved').map(key));
  return findings.filter((f) => { const k = key(f); if (known.has(k)) return false; known.add(k); return true; });
}

export interface ScanResult {
  /** Nur wahr, wenn jede Quelle vollständig gelesen und jeder Schreibvorgang bestätigt wurde. */
  ok: boolean; complete: boolean; count: number; inserted: number; insertFailed: number; notSaved: number;
  markerSaved: boolean; incomplete: string[]; resolved: 0; ranAt: string;
}

export async function runScan(store: ScanStore, now: () => Date = () => new Date()): Promise<ScanResult> {
  const findings: Finding[] = [];
  const incomplete = new Set<string>();
  const rows = async (view: ViewSpec): Promise<any[]> => {
    const read = await readAll<any>((from, to) => store.viewPage(view, from, to));
    if (!read.complete) incomplete.add(view.category);
    return read.rows;
  };

  for (const t of await rows(VIEWS.tablesWithoutRls)) findings.push({
    category: 'rls', target: `${t.schemaname}.${t.tablename}`, severity: 'high', title: 'Tabelle ohne RLS',
    detail: 'Row-Level-Security ist auf dieser Tabelle nicht aktiviert.',
    recommendation: 'ALTER TABLE ... ENABLE ROW LEVEL SECURITY + Policies definieren.', status: 'open',
  });
  for (const p of await rows(VIEWS.openPolicies)) {
    const target = `${p.schemaname}.${p.tablename}.${p.policyname}`;
    if (OPEN_POLICY_ALLOWLIST.has(target)) continue;
    findings.push({
      category: 'rls', target, severity: 'medium', title: 'Zu offene Policy',
      detail: `Policy erlaubt jedem authenticated Nutzer Zugriff (USING true) – cmd=${p.cmd}.`,
      recommendation: 'Policy an konkrete Rolle/Owner-Bedingung koppeln.', status: 'open',
    });
  }
  for (const b of await rows(VIEWS.publicBuckets)) {
    if (typeof b?.id === 'string' && b.id) findings.push(publicBucket(b.id)); else incomplete.add('storage');
  }
  for (const f of await rows(VIEWS.functionsNoSearchPath)) findings.push({
    category: 'functions', target: `public.${f.proname}(${f.args})`, severity: 'medium', title: 'Function ohne search_path',
    detail: 'SECURITY DEFINER Funktion ohne SET search_path.',
    recommendation: 'ALTER FUNCTION ... SET search_path = public.', status: 'open',
  });
  const buckets = bucketFindings(await rows(VIEWS.bucketAudit));
  findings.push(...buckets.findings);
  if (buckets.unknown > 0) incomplete.add('storage');

  const mfa = mfaFindings(await rows(VIEWS.privilegedNoMfa), await rows(VIEWS.mfaCoverage));
  findings.push(...mfa.findings);
  if (!mfa.consistent) incomplete.add('mfa');

  const stale = await rows(VIEWS.staleSessions);
  if (stale.length > 0) findings.push({
    category: 'session', target: 'login_sessions', severity: 'medium', title: `${stale.length} veraltete Sessions aktiv`,
    detail: `Es gibt ${incomplete.has('session') ? 'mindestens ' : ''}${stale.length} Login-Sessions älter als 30 Tage, die noch als aktiv markiert sind.`,
    recommendation: 'Sessions älter als X Tage automatisch invalidieren (Cron auf login_sessions).', status: 'open',
  });

  // Gleiche Befunde aus mehreren Quellen (z. B. öffentlicher Bucket) zählen einmal.
  const unique = newFindings([], findings);
  const runAt = now().toISOString();
  let inserted = 0, insertFailed = 0, notSaved = 0;
  // Die Befundliste dient nur dem Vermeiden von Dubletten. Ist sie nicht vollständig lesbar, wird nichts
  // angelegt (sonst entstünden Dubletten); die erkannten Befunde bleiben im Ergebnis ausgewiesen.
  const existing = await readAll<StoredFinding>((from, to) => store.findingsPage(from, to));
  if (!existing.complete) { incomplete.add('findings'); notSaved = unique.length; }
  else for (const f of newFindings(existing.rows, unique)) {
    try { await store.insert(f); inserted++; } catch { insertFailed++; }
  }
  if (insertFailed > 0) incomplete.add('findings');
  let markerSaved = true;
  try { await store.marker({ count: unique.length, runAt, incomplete: [...incomplete] }); } catch { markerSaved = false; }
  const complete = incomplete.size === 0 && markerSaved;
  return { ok: complete, complete, count: unique.length, inserted, insertFailed, notSaved, markerSaved, incomplete: [...incomplete], resolved: 0, ranAt: runAt };
}
