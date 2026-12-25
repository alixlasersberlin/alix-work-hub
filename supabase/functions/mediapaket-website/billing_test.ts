import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { emptyState, type WebsiteState } from '../_shared/mediapaket-website.ts';
import type { LovableMcp } from './lovable-mcp.ts';
import { applyBilling, syncBuild, type Deps, type Store } from './service.ts';
import { backgroundTargets, checkFailureIsDefinite, SYNC_BATCH } from './jobs.ts';

// Synthetic only: in-memory state, fake Lovable status and a fake billing step.
function memory(initial: WebsiteState) {
  const box = { state: initial, rev: 1 }; const events: string[] = [];
  const store: Store = {
    load: async () => ({ state: structuredClone(box.state), rev: String(box.rev) }),
    save: async (_mp, rev, state) => { if (String(box.rev) !== rev) return null; box.state = structuredClone(state); box.rev++; return String(box.rev); },
    prompts: async () => [], insertPrompt: async () => {}, event: async (_m, _u, type) => { events.push(type); },
  };
  return { store, box, events };
}
const building = (): WebsiteState => ({ ...emptyState(), status: 'building', project: { id: 'proj-1', name: 'P', created_at: '2026-12-25T09:00:00Z' }, message: { id: 'msg-1', prompt_version: 1, sent_at: '2026-12-25T09:00:00Z' } });
const mcp = (status: string) => ({ checkProject: async () => {}, getMessage: async () => ({ status }) }) as unknown as LovableMcp;
function deps(m: ReturnType<typeof memory>, remote: string, activate: (state: WebsiteState) => Record<string, unknown>) {
  const calls: WebsiteState['status'][] = [];
  const d: Deps = { store: m.store, mcp: mcp(remote), ai: null, now: () => new Date('2026-12-25T10:00:00Z'), opId: () => 'op',
    billing: { activate: async () => { calls.push(m.box.state.status); return activate(m.box.state); } } };
  return { d, calls };
}
const a = { mpId: 'mp-1', userId: null };

Deno.test('Erfolgreicher Build: Abrechnung läuft genau einmal und erst, nachdem der Erfolg gespeichert ist', async () => {
  const m = memory(building());
  const { d, calls } = deps(m, 'completed', () => ({ contract_id: 'c-1', created: true, invoice: { existing: false, invoice_id: 'i-1', number: 'RE-2026-12-0001' } }));
  const s = await syncBuild(d, a);
  assertEquals(calls, ['built'], 'the billing step sees the stored successful state');
  assertEquals(s.billing.status, 'active'); assertEquals(s.billing.contract_id, 'c-1');
  assert(m.events.includes('billing_first_invoice'));
  await syncBuild(d, a);
  assertEquals(calls.length, 1, 'a later status refresh never bills again');
});

Deno.test('Fehlgeschlagener, laufender oder ungeprüfter Build löst nie eine Abrechnung aus', async () => {
  for (const remote of ['error', 'stopped', 'running', 'awaiting_input']) {
    const m = memory(building()); const { d, calls } = deps(m, remote, () => ({ contract_id: 'c' }));
    const s = await syncBuild(d, a);
    assertEquals(calls.length, 0, remote); assert(s.billing.status !== 'active');
  }
  const m = memory(building());
  const { d, calls } = deps(m, 'completed', () => ({}));
  d.mcp = { checkProject: async () => {}, getMessage: async () => { throw new Error('timeout'); } } as unknown as LovableMcp;
  assertEquals((await syncBuild(d, a)).status, 'building'); assertEquals(calls.length, 0);
  assertEquals((await applyBilling(d, a)).billing.status, 'not_started');
});

Deno.test('Gesperrte Fälle bleiben ohne Rechnung sichtbar; technischer Fehler wird später erneut versucht', async () => {
  const blocked = memory(building());
  const b = deps(blocked, 'completed', () => ({ blocked: 'tax_review' }));
  const s = await syncBuild(b.d, a);
  assertEquals(s.billing.status, 'blocked'); assert(s.billing.blockers[0].includes('MwSt'));
  assertEquals(backgroundTargets([{ mpId: 'mp-1', state: s }], Date.now()).bill, [], 'blocked cases wait for a person, not for the job');

  const failing = memory(building()); let fail = true;
  const f = deps(failing, 'completed', () => { if (fail) throw new Error('db'); return { contract_id: 'c-2', invoice: { existing: true } }; });
  const first = await syncBuild(f.d, a);
  assertEquals(first.status, 'built'); assertEquals(first.billing.status, 'error');
  assertEquals(backgroundTargets([{ mpId: 'mp-1', state: first }], Date.now()).bill, ['mp-1']);
  fail = false;
  const second = await applyBilling(f.d, a);
  assertEquals(second.billing.status, 'active'); assert(!failing.events.includes('billing_first_invoice'), 'an existing invoice is not reported as new');
});

Deno.test('Hintergrundlauf: nur offene Aufträge mit Projekt und Baukennung, begrenzt in Alter und Anzahl', () => {
  const now = Date.parse('2026-12-25T10:00:00Z');
  const rows = [
    { mpId: 'open', state: building() },
    { mpId: 'old', state: { ...building(), message: { id: 'm', prompt_version: 1, sent_at: '2026-11-01T09:00:00Z' } } },
    { mpId: 'idle', state: emptyState() },
    { mpId: 'uncertain', state: { ...building(), status: 'uncertain' as const } },
    { mpId: 'failed', state: { ...building(), status: 'failed' as const } },
    { mpId: 'done', state: { ...building(), status: 'built' as const, built_at: '2026-12-25T09:30:00Z', billing: { status: 'active' as const, blockers: [] } } },
    { mpId: 'unbilled', state: { ...building(), status: 'built' as const, built_at: '2026-12-25T09:30:00Z' } },
  ];
  assertEquals(backgroundTargets(rows, now), { sync: ['open'], bill: ['unbilled'], domains: [] });
  const many = Array.from({ length: 40 }, (_, i) => ({ mpId: `m${i}`, state: building() }));
  assertEquals(backgroundTargets(many, now).sync.length, SYNC_BATCH);
});

Deno.test('Hintergrundprüfung: nur Ablehnung oder Vertragsbruch entzieht die Bestätigung, ein Ausfall nicht', () => {
  for (const kind of ['auth', 'contract', 'reauthorize', 'not_configured']) assert(checkFailureIsDefinite(kind));
  for (const kind of ['uncertain', 'remote', 'unavailable', 'busy', null]) assertEquals(checkFailureIsDefinite(kind), false);
});
