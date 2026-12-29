import { assert, assertEquals } from 'jsr:@std/assert@1';
import { bucketFindings, hasVerifiedMfa, isScannerFinding, reconcile, runScan, SERVICE_ONLY_BUCKETS, type Finding, type ScanStore, type StoredFinding } from './scan.ts';

// Ausschließlich erfundene Kennungen; der Speicher liegt im Arbeitsspeicher, kein Netzwerk, keine Konten.
const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222', U3 = '33333333-3333-4333-8333-333333333333';
const stored = (id: string, category: string, target: string, title: string, status = 'open'): StoredFinding => ({ id, category, target, title, status });

function memory(over: { views?: Record<string, unknown[] | 'error' | 'throw'>; privileged?: unknown[] | 'error'; verified?: Record<string, boolean | 'error'>; existing?: StoredFinding[]; existingError?: boolean } = {}) {
  const state = { existing: [...(over.existing ?? [])], inserted: [] as Finding[], resolved: [] as string[], markers: [] as string[][], factorReads: [] as string[], writes: 0 };
  const store: ScanStore = {
    view: async (name) => { const v = over.views?.[name] ?? []; if (v === 'throw') throw new Error('offline'); return v === 'error' ? { data: null, error: { code: 'X' } } : { data: v as any[], error: null }; },
    privileged: async () => over.privileged === 'error' ? { data: null, error: { code: 'X' } } : { data: (over.privileged ?? []) as any[], error: null },
    verifiedMfa: async (id) => { state.factorReads.push(id); const v = over.verified?.[id] ?? false; if (v === 'error') throw new Error('unreadable'); return v; },
    openFindings: async () => { if (over.existingError) throw new Error('unreadable'); return state.existing.filter((e) => e.status !== 'resolved'); },
    resolve: async (ids) => { state.writes++; state.resolved.push(...ids); },
    insert: async (f) => { state.writes++; state.inserted.push(f); },
    marker: async (_c, _r, incomplete) => { state.markers.push(incomplete); },
  };
  return { store, state };
}

Deno.test('MFA: nur ein bestätigter Faktor zählt (Authenticator verified oder aktive, bestätigte SMS)', () => {
  assertEquals(hasVerifiedMfa([{ status: 'verified' }], null), true);
  assertEquals(hasVerifiedMfa([{ status: 'unverified' }, { status: 'verified' }], null), true);
  assertEquals(hasVerifiedMfa([], { enabled: true, verified_at: '2026-01-01T00:00:00Z' }), true);
  for (const [factors, sms] of [
    [[{ status: 'unverified' }], null], [[], null], [null, null], [undefined, undefined], [[{ status: 'VERIFIED' }], null], [[{}], null],
    [[], { enabled: false, verified_at: '2026-01-01T00:00:00Z' }], [[], { enabled: true, verified_at: null }], [[], { enabled: true, verified_at: '' }], [[], { enabled: null, verified_at: '2026-01-01T00:00:00Z' }],
  ] as const) assertEquals(hasVerifiedMfa(factors as any, sms as any), false, JSON.stringify([factors, sms]));
});

Deno.test('MFA: behobener Altbefund wird geschlossen, fehlender Faktor bleibt offen bzw. wird neu gemeldet', async () => {
  const { store, state } = memory({
    privileged: [{ user_id: U1, role: 'Super Admin', email: 'eins@example.test' }, { user_id: U2, role: 'Admin', email: 'zwei@example.test' }, { user_id: U3, role: 'Finance' }, { user_id: U3, role: 'QM' }],
    verified: { [U1]: true, [U2]: false, [U3]: false },
    existing: [stored('a', 'mfa', `user:${U1}`, 'MFA fehlt: Super Admin'), stored('b', 'mfa', `user:${U2}`, 'MFA fehlt: Admin', 'in_progress')],
  });
  const result = await runScan(store, () => new Date('2027-01-01T00:00:00Z'));
  assertEquals(state.resolved, ['a']);
  assertEquals(state.inserted.map((f) => `${f.target}|${f.title}`), [`user:${U3}|MFA fehlt: Finance`, `user:${U3}|MFA fehlt: QM`]);
  assertEquals(state.factorReads, [U1, U2, U3]);
  assert(state.inserted.every((f) => f.severity === 'high' && f.status === 'open'));
  assertEquals([result.count, result.inserted, result.resolved, result.incomplete], [3, 2, 1, []]);
});

Deno.test('MFA: unlesbarer Faktor- oder Rollenstand schließt nichts und meldet nichts als geschützt', async () => {
  const existing = [stored('a', 'mfa', `user:${U1}`, 'MFA fehlt: Super Admin'), stored('s', 'storage', 'bucket:alt', 'Bucket ohne Zugriffsregeln')];
  for (const over of [{ privileged: 'error' as const }, { privileged: [{ user_id: U1, role: 'Super Admin' }], verified: { [U1]: 'error' as const } }]) {
    const { store, state } = memory({ ...over, existing });
    const result = await runScan(store);
    assertEquals(result.incomplete, ['mfa']);
    assertEquals(state.resolved, ['s']); // vollständig geprüfter Bereich wird weiterhin abgeglichen
    assertEquals(state.inserted, []);
    assertEquals(state.markers, [['mfa']]);
  }
});

Deno.test('Ablage: reiner Dienst-Bucket ist kein Befund, alter Befund wird geschlossen; andere und öffentliche bleiben gemeldet', async () => {
  assertEquals([...SERVICE_ONLY_BUCKETS], ['last-offer-docs']);
  assertEquals(bucketFindings([{ id: 'last-offer-docs', status: 'no_policies' }, { id: 'last-offer-docs-2', status: 'no_policies' }, { id: 'ok', status: 'ok' }]).map((f) => f.target), ['bucket:last-offer-docs-2']);
  const { store, state } = memory({
    views: { security_scan_bucket_audit: [{ id: 'last-offer-docs', status: 'no_policies' }, { id: 'anderer', status: 'no_policies' }], security_scan_public_buckets: [{ id: 'last-offer-docs' }] },
    existing: [stored('x', 'storage', 'bucket:last-offer-docs', 'Bucket ohne Zugriffsregeln'), stored('y', 'storage', 'bucket:anderer', 'Bucket ohne Zugriffsregeln')],
  });
  await runScan(store);
  assertEquals(state.resolved, ['x']);
  assertEquals(state.inserted.map((f) => `${f.target}|${f.title}`), ['bucket:last-offer-docs|Öffentlicher Storage-Bucket']);
});

Deno.test('Abgleich: Lesefehler eines Bereichs hält dessen Befunde offen; fremde und von Hand angelegte Befunde bleiben unberührt', async () => {
  const existing = [
    stored('r', 'rls', 'public.t', 'Tabelle ohne RLS'), stored('f', 'functions', 'public.f()', 'Function ohne search_path'),
    stored('m', 'mfa', 'user:x', 'Manuelle MFA-Prüfung'), stored('c', 'compliance', 'x', 'Tabelle ohne RLS'), stored('h', 'storage', 'intern', 'Bucket ohne Zugriffsregeln'),
    stored('old', 'session', 'login_sessions', '7 veraltete Sessions aktiv'), stored('done', 'rls', 'public.z', 'Tabelle ohne RLS', 'resolved'),
  ];
  for (const failure of ['error', 'throw'] as const) {
    const { store, state } = memory({ views: { security_scan_open_policies: failure, security_scan_stale_sessions: [{ user_id: U1 }, { user_id: U2 }] }, existing });
    const result = await runScan(store);
    assertEquals(result.incomplete, ['rls']);
    assertEquals(state.resolved.sort(), ['f', 'old']);
    assertEquals(state.inserted.map((f) => f.title), ['2 veraltete Sessions aktiv']);
  }
  assertEquals(isScannerFinding({ category: 'mfa', target: 'user:x', title: 'MFA fehlt: Admin' }), true);
  assertEquals(isScannerFinding({ category: 'auto-scan-marker', target: 'scheduler', title: 'Auto-Scan Lauf' }), false);
});

Deno.test('Abgleich: gleicher offener Befund wird nicht doppelt angelegt; unlesbare Befundliste bricht ohne Schreibvorgang ab', async () => {
  const f: Finding = { category: 'rls', target: 'public.t', severity: 'high', title: 'Tabelle ohne RLS', detail: '', recommendation: '', status: 'open' };
  assertEquals(reconcile([stored('1', 'rls', 'public.t', 'Tabelle ohne RLS', 'accepted')], [f, f], new Set()), { insert: [], resolveIds: [] });
  assertEquals(reconcile([], [f, f], new Set()).insert.length, 1);
  assertEquals(reconcile([stored('1', 'rls', 'public.t', 'Tabelle ohne RLS', 'resolved')], [f], new Set()).insert.length, 1);
  const { store, state } = memory({ views: { security_scan_tables_without_rls: [{ schemaname: 'public', tablename: 't' }] }, existingError: true });
  let failed = false;
  try { await runScan(store); } catch { failed = true; }
  assertEquals([failed, state.writes, state.markers.length], [true, 0, 0]);
});
