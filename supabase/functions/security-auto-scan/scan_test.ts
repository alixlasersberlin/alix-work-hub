import { assert, assertEquals } from 'jsr:@std/assert@1';
import { bucketFindings, MAX_ROWS, mfaFindings, newFindings, PAGE_SIZE, PRIVILEGED_ROLES, readAll, runScan, VIEWS, type Finding, type ScanStore, type StoredFinding } from './scan.ts';

// Ausschließlich erfundene Kennungen; der Speicher liegt im Arbeitsspeicher, kein Netzwerk, keine Konten.
const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222', U3 = '33333333-3333-4333-8333-333333333333';
const stored = (id: string, category: string, target: string, title: string, status = 'open'): StoredFinding => ({ id, category, target, title, status });
const coverage = (without: Partial<Record<string, number>> = {}) => PRIVILEGED_ROLES.map((role) => ({ role, users: 5, with_mfa: 5 - (without[role] ?? 0), without_mfa: without[role] ?? 0 }));
type Source = unknown[] | 'error' | 'throw';

function memory(over: { views?: Record<string, Source>; existing?: StoredFinding[] | 'error' | 'throw'; insertFails?: (f: Finding) => boolean; markerFails?: boolean } = {}) {
  const views: Record<string, Source> = { security_scan_mfa_coverage: coverage(), ...over.views };
  const before = Array.isArray(over.existing) ? over.existing.map((e) => ({ ...e })) : [];
  const state = { existing: before.map((e) => ({ ...e })), before, inserted: [] as Finding[], markers: [] as { count: number; incomplete: string[] }[], pages: [] as string[] };
  const slice = (source: Source, from: number, to: number) => {
    if (source === 'throw') throw new Error('offline');
    return source === 'error' ? { data: null, error: { code: 'X' } } : { data: (source as any[]).slice(from, to + 1), error: null };
  };
  const store: ScanStore = {
    viewPage: async (view, from, to) => { state.pages.push(`${view.name}:${view.order.join(',')}:${from}-${to}`); return slice(views[view.name] ?? [], from, to); },
    findingsPage: async (from, to) => slice(over.existing ?? [], from, to) as any,
    insert: async (f) => { if (over.insertFails?.(f)) throw new Error('insert'); state.inserted.push(f); },
    marker: async (note) => { if (over.markerFails) throw new Error('marker'); state.markers.push({ count: note.count, incomplete: note.incomplete }); },
  };
  return { store, state };
}
const titles = (list: Finding[]) => list.map((f) => `${f.target}|${f.title}`);

Deno.test('Vertrag: der Speicher kann nur lesen, anlegen und den Laufvermerk schreiben – kein Schließen oder Ändern', () => {
  const { store } = memory();
  assertEquals(Object.keys(store).sort(), ['findingsPage', 'insert', 'marker', 'viewPage']);
  assertEquals([VIEWS.privilegedNoMfa.name, VIEWS.mfaCoverage.name], ['security_scan_privileged_no_mfa', 'security_scan_mfa_coverage']);
  for (const v of Object.values(VIEWS)) assert(v.order.length > 0, v.name);
});

Deno.test('MFA: nur die kanonische Audit-Sicht entscheidet – bestätigt fehlt in der Sicht, unbestätigt steht darin', async () => {
  // U1 hat einen bestätigten Faktor und steht deshalb nicht in der Sicht; U2 (unbestätigt) und U3 stehen darin.
  const { store, state } = memory({ views: {
    security_scan_privileged_no_mfa: [{ user_id: U2, role: 'Admin', email: 'zwei@example.test' }, { user_id: U3, role: 'Finance' }, { user_id: U3, role: 'QM' }, { user_id: U3, role: 'QM' }],
    security_scan_mfa_coverage: coverage({ Admin: 1, Finance: 1, QM: 1 }),
  }, existing: [stored('b', 'mfa', `user:${U2}`, 'MFA fehlt: Admin', 'in_progress')] });
  const result = await runScan(store, () => new Date('2027-01-01T00:00:00Z'));
  assertEquals(titles(state.inserted), [`user:${U3}|MFA fehlt: Finance`, `user:${U3}|MFA fehlt: QM`]);
  assert(state.inserted.every((f) => f.severity === 'high' && f.status === 'open' && !f.target.includes(U1)));
  assertEquals([result.ok, result.complete, result.count, result.inserted, result.resolved, result.incomplete], [true, true, 3, 2, 0, []]);
  // Gelesen werden nur Prüfsichten, jeweils mit stabiler Sortierung; keine Konten-, Faktor- oder SMS-Quelle.
  assert(state.pages.includes('security_scan_privileged_no_mfa:user_id,role:0-999') && state.pages.includes('security_scan_mfa_coverage:role:0-999'));
  assert(state.pages.every((p) => p.startsWith('security_scan_')));
});

Deno.test('MFA: nicht lesbarer oder widersprüchlicher Stand ergibt keine Entwarnung; erkannte Fälle werden trotzdem gemeldet', async () => {
  const row = { user_id: U2, role: 'Admin' };
  const cases: Record<string, Record<string, Source>> = {
    'Sicht nicht lesbar': { security_scan_privileged_no_mfa: 'error' },
    'Sicht bricht ab': { security_scan_privileged_no_mfa: 'throw' },
    'Abdeckung nicht lesbar': { security_scan_privileged_no_mfa: [row], security_scan_mfa_coverage: 'error' },
    'Abdeckung zählt mehr als die Sicht zeigt': { security_scan_privileged_no_mfa: [row], security_scan_mfa_coverage: coverage({ Admin: 2 }) },
    'Abdeckung meldet Lücke, Sicht ist leer': { security_scan_privileged_no_mfa: [], security_scan_mfa_coverage: coverage({ 'Super Admin': 1 }) },
    'Rolle fehlt in der Abdeckung': { security_scan_privileged_no_mfa: [row], security_scan_mfa_coverage: coverage({ Admin: 1 }).filter((c) => c.role !== 'QM') },
    'Zeile ohne Konto': { security_scan_privileged_no_mfa: [row, { user_id: null, role: 'Admin' }], security_scan_mfa_coverage: coverage({ Admin: 1 }) },
    'unbekannte Rolle': { security_scan_privileged_no_mfa: [row, { user_id: U3, role: 'Gast' }], security_scan_mfa_coverage: coverage({ Admin: 1 }) },
  };
  for (const [name, views] of Object.entries(cases)) {
    const { store, state } = memory({ views });
    const result = await runScan(store);
    assertEquals([result.ok, result.complete, result.incomplete, result.resolved], [false, false, ['mfa'], 0], name);
    assertEquals(state.markers.map((m) => m.incomplete), [['mfa']], name);
    const expected = Array.isArray(views.security_scan_privileged_no_mfa) && views.security_scan_privileged_no_mfa.length ? [`user:${U2}|MFA fehlt: Admin`] : [];
    assertEquals(titles(state.inserted), expected, name);
  }
  assertEquals(mfaFindings([], coverage()), { findings: [], consistent: true });
  assertEquals(mfaFindings([], coverage().map((c) => ({ ...c, without_mfa: null }))).consistent, false);
  assertEquals(mfaFindings([], []).consistent, false);
});

Deno.test('Ablage: keine Ausnahme nach Bucket-Namen – privat ohne Regel bleibt prüfbedürftig, öffentlich wird immer gemeldet', async () => {
  const { findings, unknown } = bucketFindings([
    { id: 'last-offer-docs', status: 'no_policies' }, { id: 'frei', status: 'public' }, { id: 'geregelt', status: 'ok' }, { id: 'neu', status: 'etwas' }, { id: null, status: 'public' },
  ]);
  assertEquals(titles(findings), ['bucket:last-offer-docs|Bucket ohne Zugriffsregeln', 'bucket:frei|Öffentlicher Storage-Bucket']);
  assertEquals(unknown, 2);
  const text = `${findings[0].detail} ${findings[0].recommendation}`;
  assert(!/jede[rmn]? (angemeldete|authenticated|Nutzer|Benutzer)/i.test(text) && !/verweigert/.test(text), text);
  assert(/restriktive Regel/.test(text) && /muss geprüft werden/.test(text) && /Keine öffentliche Freigabe/.test(text));

  const { store, state } = memory({ views: {
    security_scan_bucket_audit: [{ id: 'last-offer-docs', status: 'no_policies' }, { id: 'frei', status: 'public' }, { id: 'geregelt', status: 'ok' }],
    security_scan_public_buckets: [{ id: 'frei' }, { id: 'last-offer-docs-alt' }],
  }, existing: [stored('x', 'storage', 'bucket:last-offer-docs', 'Bucket ohne Zugriffsregeln')] });
  const result = await runScan(store);
  assertEquals(titles(state.inserted), ['bucket:frei|Öffentlicher Storage-Bucket', 'bucket:last-offer-docs-alt|Öffentlicher Storage-Bucket']);
  assertEquals([result.count, result.complete], [3, true]); // der bestehende Befund bleibt gezählt und offen
  const unknownStatus = await runScan(memory({ views: { security_scan_bucket_audit: [{ id: 'a', status: 'no_policies' }, { id: 'b', status: 'offen?' }] } }).store);
  assertEquals([unknownStatus.complete, unknownStatus.incomplete, unknownStatus.inserted], [false, ['storage'], 1]);
});

Deno.test('Kein automatisches Schließen: manuelle, freigegebene und frühere Scan-Befunde bleiben unverändert, auch wenn nichts mehr gemeldet wird', async () => {
  const existing = [
    stored('r', 'rls', 'public.t', 'Tabelle ohne RLS'), stored('f', 'functions', 'public.f()', 'Function ohne search_path', 'accepted'),
    stored('m', 'mfa', `user:${U1}`, 'MFA fehlt: Super Admin'), stored('h', 'mfa', 'user:x', 'Manuelle MFA-Prüfung', 'in_progress'),
    stored('s', 'storage', 'bucket:last-offer-docs', 'Bucket ohne Zugriffsregeln'), stored('o', 'session', 'login_sessions', '7 veraltete Sessions aktiv'),
    stored('c', 'compliance', 'x', 'Von Hand erfasst', 'approved'),
  ];
  const { store, state } = memory({ existing });
  const result = await runScan(store);
  assertEquals(state.existing, state.before);
  assertEquals([result.complete, result.count, result.inserted, result.resolved, state.inserted.length], [true, 0, 0, 0, 0]);
});

Deno.test('Teilbestand: Fehler einer Quelle macht den Lauf prüfbar unvollständig; neue Befunde anderer Quellen und derselben Kategorie werden trotzdem angelegt', async () => {
  for (const failure of ['error', 'throw'] as const) {
    const { store, state } = memory({ views: {
      security_scan_open_policies: failure, security_scan_tables_without_rls: [{ schemaname: 'public', tablename: 't' }],
      security_scan_stale_sessions: [{ user_id: U1 }, { user_id: U2 }], security_scan_functions_no_searchpath: failure,
    } });
    const result = await runScan(store);
    assertEquals([result.ok, result.complete, result.incomplete], [false, false, ['rls', 'functions']]);
    assertEquals(titles(state.inserted), ['public.t|Tabelle ohne RLS', 'login_sessions|2 veraltete Sessions aktiv']);
    assertEquals(state.markers, [{ count: 2, incomplete: result.incomplete }]);
  }
});

Deno.test('Seitenweises Lesen: alle Seiten werden gelesen; Fehler auf späterer Seite oder erreichte Obergrenze gilt als unvollständig', async () => {
  const many = Array.from({ length: PAGE_SIZE + 3 }, (_, i) => ({ schemaname: 'public', tablename: `t${i}` }));
  const full = memory({ views: { security_scan_tables_without_rls: many } });
  const result = await runScan(full.store);
  assertEquals([result.complete, result.count, full.state.inserted.length], [true, PAGE_SIZE + 3, PAGE_SIZE + 3]);
  assert(full.state.pages.includes(`security_scan_tables_without_rls:schemaname,tablename:${PAGE_SIZE}-${2 * PAGE_SIZE - 1}`));

  const page = Array.from({ length: PAGE_SIZE }, (_, i) => ({ i }));
  const broken = await readAll(async (from) => from === 0 ? { data: page, error: null } : { data: null, error: { code: 'X' } });
  assertEquals([broken.complete, broken.rows.length], [false, PAGE_SIZE]);
  let calls = 0;
  const capped = await readAll(async () => { calls++; return { data: page, error: null }; });
  assertEquals([capped.complete, capped.rows.length, calls], [false, MAX_ROWS, MAX_ROWS / PAGE_SIZE]);
  assertEquals((await readAll(async () => ({ data: page.slice(0, 5), error: null }))).complete, true);
  assertEquals((await readAll(async () => ({ data: 'x' as any, error: null }))).complete, false);
});

Deno.test('Befundliste: gleicher offener Befund wird nicht doppelt angelegt; unlesbare Liste legt nichts an und meldet die erkannten Befunde als nicht gespeichert', async () => {
  const f: Finding = { category: 'rls', target: 'public.t', severity: 'high', title: 'Tabelle ohne RLS', detail: '', recommendation: '', status: 'open' };
  assertEquals(newFindings([stored('1', 'rls', 'public.t', 'Tabelle ohne RLS', 'accepted')], [f, f]), []);
  assertEquals(newFindings([], [f, f]).length, 1);
  assertEquals(newFindings([stored('1', 'rls', 'public.t', 'Tabelle ohne RLS', 'resolved')], [f]).length, 1);
  const manyOpen = [...Array.from({ length: PAGE_SIZE }, (_, i) => stored(`p${i}`, 'x', `t${i}`, 'x')), stored('last', 'rls', 'public.t', 'Tabelle ohne RLS')];
  const paged = memory({ views: { security_scan_tables_without_rls: [{ schemaname: 'public', tablename: 't' }] }, existing: manyOpen });
  assertEquals([(await runScan(paged.store)).inserted, paged.state.inserted.length], [0, 0]); // Treffer liegt auf der zweiten Seite
  for (const existing of ['error', 'throw'] as const) {
    const { store, state } = memory({ views: { security_scan_tables_without_rls: [{ schemaname: 'public', tablename: 't' }] }, existing });
    const result = await runScan(store);
    assertEquals([result.ok, result.complete, result.count, result.inserted, result.notSaved, result.incomplete], [false, false, 1, 0, 1, ['findings']]);
    assertEquals(state.inserted, []);
    assertEquals(state.markers, [{ count: 1, incomplete: ['findings'] }]);
  }
});

Deno.test('Schreibfehler: fehlgeschlagenes Anlegen oder fehlender Laufvermerk gilt nie als Erfolg; übrige Befunde werden weiter angelegt', async () => {
  const views = { security_scan_tables_without_rls: [{ schemaname: 'public', tablename: 'a' }, { schemaname: 'public', tablename: 'b' }] };
  const insert = memory({ views, insertFails: (f) => f.target === 'public.a' });
  const r1 = await runScan(insert.store);
  assertEquals([r1.ok, r1.complete, r1.inserted, r1.insertFailed, r1.incomplete, r1.markerSaved], [false, false, 1, 1, ['findings'], true]);
  assertEquals(titles(insert.state.inserted), ['public.b|Tabelle ohne RLS']);
  assertEquals(insert.state.markers, [{ count: 2, incomplete: ['findings'] }]);
  const marker = memory({ views, markerFails: true });
  const r2 = await runScan(marker.store);
  assertEquals([r2.ok, r2.complete, r2.inserted, r2.markerSaved, r2.incomplete], [false, false, 2, false, []]);
});
