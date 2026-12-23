import { assertEquals } from 'jsr:@std/assert@1';
import { handleGreeting, type ConsentRow, type GreetingCtx } from './greeting.ts';

const CUSTOMER = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-12-23T07:00:00.000Z';
function ctx(over: Partial<GreetingCtx> = {}, existing: ConsentRow | null = null) {
  const state = { row: existing, saves: 0 };
  const c: GreetingCtx = {
    userId: 'u-1', roles: ['Admin'], internal: true, nowIso: NOW,
    readable: async () => true,
    load: async () => state.row,
    save: async (_id, row) => { state.row = row; state.saves++; },
    reply: (body, status = 200) => new Response(JSON.stringify(body), { status }),
    ...over,
  };
  return { c, state };
}
const grant = { action: 'greeting_consent_grant', customer_id: CUSTOMER, salutation: 'herr', first_name: ' Max ', last_name: 'Beispiel', consent_note: 'Telefonisch am 23.12.2026 zugestimmt.' };
const run = async (input: any, c: GreetingCtx) => { const r = await handleGreeting(input, c); return [r.status, await r.json()] as [number, any]; };

Deno.test('Namensansprache: standardmäßig aus – ohne Eintrag keine Freigabe', async () => {
  const { c, state } = ctx();
  const [status, body] = await run({ action: 'greeting_consent_get', customer_id: CUSTOMER }, c);
  assertEquals([status, body.active, body.greeting, state.saves], [200, false, null, 0]);
});

Deno.test('Namensansprache: Admin trägt dokumentierte Freigabe ein, Widerruf beendet sie, erneute Freigabe bleibt nachvollziehbar', async () => {
  const { c, state } = ctx();
  const [s1, b1] = await run(grant, c);
  assertEquals([s1, b1.active, b1.first_name, b1.greeting.startsWith('Guten Tag, Herr Beispiel.')], [200, true, 'Max', true]);
  assertEquals([state.row?.granted_by, state.row?.revoked_at], ['u-1', null]);
  const [s2, b2] = await run({ action: 'greeting_consent_revoke', customer_id: CUSTOMER }, c);
  assertEquals([s2, b2.active, b2.greeting, state.row?.revoked_at, state.row?.revoked_by], [200, false, null, NOW, 'u-1']);
  await run({ action: 'greeting_consent_revoke', customer_id: CUSTOMER }, c); // zweiter Widerruf ändert nichts
  assertEquals(state.saves, 2);
  await run(grant, c);
  assertEquals((state.row?.history as any[]).map((h) => h.action), ['granted', 'revoked', 'granted']);
});

Deno.test('Namensansprache: Freigabe nur Admin/Super Admin, Widerruf durch jeden internen Mitarbeiter mit Kundenzugriff', async () => {
  const staff = ctx({ roles: ['Order'] });
  assertEquals((await run(grant, staff.c))[0], 403);
  assertEquals(staff.state.saves, 0);
  const active: ConsentRow = { salutation: null, first_name: 'Erika', last_name: 'Beispiel', consent_note: 'Schriftlich bestätigt.', granted_at: NOW, granted_by: 'u-9', revoked_at: null, revoked_by: null, history: [] };
  const revoker = ctx({ roles: ['Read Only'] }, active);
  const [status, body] = await run({ action: 'greeting_consent_revoke', customer_id: CUSTOMER }, revoker.c);
  assertEquals([status, body.active, body.can_grant], [200, false, false]);
});

Deno.test('Namensansprache: kein Zugriff für Externe oder auf nicht zugängliche Kunden; ungültige Namen werden abgelehnt', async () => {
  for (const action of ['greeting_consent_get', 'greeting_consent_grant', 'greeting_consent_revoke']) {
    const external = ctx({ internal: false });
    assertEquals((await run({ ...grant, action }, external.c))[0], 403);
    const hidden = ctx({ readable: async () => false });
    assertEquals((await run({ ...grant, action }, hidden.c))[0], 404);
    assertEquals(external.state.saves + hidden.state.saves, 0);
  }
  for (const bad of [{ last_name: 'Beispiel GmbH' }, { first_name: '' }, { last_name: 'Beispiel 2' }, { first_name: 'Dr. Max' }]) {
    const { c, state } = ctx();
    assertEquals([(await run({ ...grant, ...bad }, c))[0], state.saves], [400, 0]);
  }
});
