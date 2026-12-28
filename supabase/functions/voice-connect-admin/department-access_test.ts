import { assertEquals } from 'jsr:@std/assert@1';
import { callbackAllowed, callbackDepartments, CallbackConfig } from '../_shared/voice-connect/rueckruf.ts';
import { notifyNew, escalateDue } from '../_shared/voice-connect/notify.ts';
import { callsWithoutCallback, configToSave, handleZentrale } from './zentrale.ts';

const USER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const FOREIGN = '33333333-3333-4333-8333-333333333333';
const config = CallbackConfig.parse({ department_members: { technik: [USER] } });
const stamp = '2026-12-23T04:38:00.000Z';

Deno.test('Mitarbeiterzugriff ausschließlich auf explizit zugewiesene Abteilungen, nicht durch Empfänger', () => {
  assertEquals(callbackDepartments(config, USER, ['Read Only']), ['technik']);
  assertEquals(callbackAllowed(config, USER, ['Read Only'], 'sales'), false);
  assertEquals(callbackAllowed(config, USER, ['Read Only'], 'technik'), true);
  assertEquals(callbackDepartments(CallbackConfig.parse({ recipients: { technik: [USER] } }), USER, ['Read Only']), []);
  assertEquals(callbackDepartments(config, ADMIN, ['Admin']).length, 5);
  assertEquals(callbackDepartments(config, ADMIN, ['Super Admin']).length, 5);
});

function fixture(user = USER, roles = ['Read Only'], active = true, member = true, portal = false) {
  const tables: Record<string, any[]> = {
    voice_connect_settings: [{ tenant_id: 'de', callback_config: config }],
    user_tenant_access: member ? [{ tenant_id: 'de', user_id: user }] : [{ tenant_id: 'other', user_id: user }],
    user_profiles: [{ id: user, full_name: 'Test Mitarbeiter', is_active: active, account_status: 'active', invitation_status: 'accepted', password_reset_required: false }],
    user_roles: roles.map((name) => ({ user_id: user, roles: { name } })),
    customer_portal_users: portal ? [{ user_id: user }] : [],
    voice_callback_requests: ['technik', 'sales'].map((department, i) => ({ id: `cb-${i}`, tenant_id: 'de', department, created_at: stamp, updated_at: stamp, status: 'new', handled_by: null, internal_note: null, history: [], is_test: false })),
    customers: [],
  };
  const writes: string[] = [];
  const admin = { from(table: string) {
    let filtered = [...(tables[table] ?? [])];
    let patch: any = null;
    let deleting = false;
    const finish = () => {
      if (patch) { writes.push(table); filtered.forEach((r) => Object.assign(r, patch)); }
      if (deleting) { writes.push(table); tables[table] = tables[table].filter((r) => !filtered.includes(r)); }
      return { data: filtered, error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, range: () => q,
      eq: (key: string, value: any) => { filtered = filtered.filter((r) => r[key] === value); return q; },
      in: (key: string, values: any[]) => { filtered = filtered.filter((r) => values.includes(r[key])); return q; },
      delete: () => { deleting = true; return q; },
      update: (value: any) => { patch = value; return q; },
      maybeSingle: async () => ({ ...finish(), data: filtered[0] ?? null }),
      then: (resolve: any, reject: any) => Promise.resolve(finish()).then(resolve, reject),
    };
    return q;
  } };
  const ctx: any = { admin, caller: admin, user: { id: user }, roles, tenant: { id: 'de', code: 'DE', zoho_source_system: 'zoho_eu_1' }, reply: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }) };
  return { ctx, writes, tables };
}

Deno.test('Liste ist serverseitig nach Abteilung gefiltert; keine fremden Rückrufe oder Zuweisungen', async () => {
  const f = fixture();
  const response = await handleZentrale({ action: 'callbacks_list' }, f.ctx);
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.callbacks.map((r: any) => r.department), ['technik']);
  assertEquals(body.departments, ['technik']);
  assertEquals(body.can_configure, false);
  assertEquals(Object.keys(body.config.department_members), ['technik']);
});

Deno.test('Kundenakte zeigt nur bestätigte Kundenzuordnungen eigener Abteilungen und keine Telefontreffer', async () => {
  const f = fixture();
  f.tables.customers.push({ id: 'customer-1', company_name: 'Synthetisch', source_system: 'manual' });
  f.tables.voice_callback_requests[0].customer_id = 'customer-1';
  f.tables.voice_callback_requests[0].conversation_id = 'conv_confirmed';
  f.tables.voice_callback_requests[1].customer_id = 'customer-1';
  f.tables.voice_callback_requests.push({ ...f.tables.voice_callback_requests[0], id: 'test', is_test: true });
  f.tables.voice_call_events = [{ id: 'event-1', tenant_id: 'de', conversation_id: 'conv_confirmed', is_test: false }, { id: 'phone-only', tenant_id: 'de', conversation_id: 'conv_phone', matched_customer_id: 'customer-1', is_test: false }, { id: 'other-tenant', tenant_id: 'other', conversation_id: 'conv_confirmed', is_test: false }];
  const response = await handleZentrale({ action: 'customer_calls', customer_id: 'customer-1' }, f.ctx);
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.callbacks.map((r: any) => r.id), ['cb-0']);
  assertEquals(body.events.map((r: any) => r.id), ['event-1']);
  assertEquals((await handleZentrale({ action: 'customer_calls', customer_id: 'invisible' }, f.ctx)).status, 404);
  assertEquals(f.writes, []);
});

Deno.test('Fremde Abteilung sperrt jede Detailaktion auch mit bekannter Rückruf-ID', async () => {
  for (const action of ['callback_update', 'callback_customer_suggest', 'callback_link_customer']) {
    const f = fixture();
    const response = await handleZentrale({ action, id: 'cb-1', status: 'done', internal_note: 'Test', customer_id: null }, f.ctx);
    assertEquals(response.status, 404);
    assertEquals(f.writes, []);
  }
});

Deno.test('Zugewiesener Mitarbeiter kann übernehmen, Status ändern und Notiz speichern', async () => {
  const f = fixture();
  const response = await handleZentrale({ action: 'callback_update', id: 'cb-0', take_over: true, status: 'done', internal_note: 'Testnotiz', expected_updated_at: stamp }, f.ctx);
  assertEquals(response.status, 200);
  const row = f.tables.voice_callback_requests[0];
  assertEquals([row.handled_by, row.status, row.internal_note], [USER, 'done', 'Testnotiz']);
  assertEquals(row.history.map((h: any) => h.action), ['uebernommen', 'status', 'notiz']);
  assertEquals(f.tables.voice_callback_requests[1].status, 'new');
});

Deno.test('Keine Abteilungsrechte ohne aktives Konto, internen Status und Mandantenzugang', async () => {
  for (const f of [fixture(USER, ['Read Only'], false), fixture(USER, ['Read Only'], true, false), fixture(USER, ['Lieferant']), fixture(USER, ['Lieferant Jerry']), fixture(USER, ['Lieferant', 'Admin']), fixture(USER, ['Angebotsersteller']), fixture(USER, ['Admin'], true, true, true), fixture(FOREIGN)]) {
    assertEquals((await handleZentrale({ action: 'callbacks_list' }, f.ctx)).status, 403);
    assertEquals((await (await handleZentrale({ action: 'callback_access' }, f.ctx)).json()).allowed, false);
    assertEquals(f.writes, []);
  }
});

Deno.test('Nur Super Admin kann die Abteilungszuordnung ändern; Admin behält alle Rückrufe', async () => {
  for (const f of [fixture(), fixture(ADMIN, ['Admin'])]) {
    assertEquals((await handleZentrale({ action: 'callback_config_save', config }, f.ctx)).status, 403);
    assertEquals(f.writes, []);
  }
  const admin = fixture(ADMIN, ['Admin']);
  assertEquals((await (await handleZentrale({ action: 'callbacks_list' }, admin.ctx)).json()).callbacks.length, 2);
  const superadmin = fixture(ADMIN, ['Super Admin']);
  assertEquals((await handleZentrale({ action: 'callback_config_save', config: { department_members: { technik: [ADMIN] } } }, superadmin.ctx)).status, 200);
  assertEquals(superadmin.writes, ['voice_connect_settings']);
});

Deno.test('Zuweisungen nur an aktive Mandantenmitglieder; Empfänger brauchen passenden Zugriff', () => {
  const staff = [{ id: USER, roles: ['Read Only'] }];
  assertEquals('error' in configToSave({ department_members: { technik: [FOREIGN] } }, {}, [USER], stamp, staff), true);
  assertEquals('error' in configToSave({ recipients: { technik: [USER] } }, {}, [USER], stamp, staff), true);
  assertEquals('config' in configToSave({ department_members: { technik: [USER] }, recipients: { technik: [USER] } }, {}, [USER], stamp, staff), true);
});

Deno.test('Mitarbeiter erhalten neue Hinweise und Eskalation nur zu ihrer Abteilung, keine echten Nachrichten', async () => {
  const sent: any[] = [];
  const c = CallbackConfig.parse({ ...config, notify_enabled: true, recipients: { technik: [USER], sales: [USER] }, escalation_enabled: true, escalation_since: '2026-12-22T00:00:00Z', escalation_recipients: [USER] });
  const rows = ['technik', 'sales'].map((department, i) => ({ id: `cb-${i}`, tenant_id: 'de', department, status: 'new', is_test: false, notified_at: null, escalated_at: null, created_at: stamp }));
  const deps: any = { config: async () => c, callback: async (id: string) => rows.find((r) => r.id === id), openCallbacks: async () => rows, eligibleStaff: async () => [{ id: USER, name: 'Test', roles: ['Read Only'] }], claim: async () => true, insert: async (n: any[]) => sent.push(...n) };
  assertEquals(await notifyNew('cb-0', deps, stamp), 'sent');
  assertEquals(await notifyNew('cb-1', deps, stamp), 'no_recipients');
  assertEquals((await escalateDue('de', deps, '2026-12-23T15:00:00Z')).escalated, 1);
  assertEquals(sent.length, 2);
  assertEquals(sent.every((n) => n.action_url.endsWith('cb-0')), true);
});
Deno.test('Löschen ausschließlich Super Admin, mit Bestätigung und unverändertem Stand', async () => {
  for (const f of [fixture(), fixture(ADMIN, ['Admin']), fixture(ADMIN, ['Super Admin'], false), fixture(ADMIN, ['Super Admin'], true, false), fixture(ADMIN, ['Super Admin'], true, true, true)]) {
    assertEquals((await handleZentrale({ action: 'callback_delete', id: 'cb-0', expected_updated_at: stamp, confirmed: true }, f.ctx)).status, 403);
    assertEquals(f.writes, []);
  }
  const f = fixture(ADMIN, ['Super Admin']);
  assertEquals((await (await handleZentrale({ action: 'callbacks_list' }, f.ctx)).json()).can_delete, true);
  assertEquals((await handleZentrale({ action: 'callback_delete', id: 'cb-0', expected_updated_at: stamp }, f.ctx)).status, 400);
  assertEquals((await handleZentrale({ action: 'callback_delete', id: 'cb-0', expected_updated_at: 'old', confirmed: true }, f.ctx)).status, 409);
  assertEquals(f.writes, []);
  f.tables.voice_callback_requests.push({ ...f.tables.voice_callback_requests[0], id: 'foreign', tenant_id: 'other' });
  assertEquals((await handleZentrale({ action: 'callback_delete', id: 'foreign', expected_updated_at: stamp, confirmed: true }, f.ctx)).status, 404);
  const result = await handleZentrale({ action: 'callback_delete', id: 'cb-0', expected_updated_at: stamp, confirmed: true }, f.ctx);
  assertEquals(result.status, 200);
  assertEquals(await result.json(), { success: true });
  assertEquals(f.tables.voice_callback_requests.map((r) => r.id), ['cb-1', 'foreign']);
  assertEquals(f.writes, ['voice_callback_requests']);
  assertEquals((await handleZentrale({ action: 'callback_delete', id: 'cb-0', expected_updated_at: stamp, confirmed: true }, f.ctx)).status, 404);
  const staff = fixture();
  assertEquals((await (await handleZentrale({ action: 'callbacks_list' }, staff.ctx)).json()).can_delete, false);
});

Deno.test('Anrufe ohne Rückrufwunsch: nur Gespräche ohne Rückrufeintrag, nur mit Zugriff auf Allgemein', async () => {
  assertEquals(callsWithoutCallback([{ conversation_id: 'a' }, { conversation_id: 'b' }], ['b']).map((e) => e.conversation_id), ['a']);
  const events = [
    { id: 'e1', tenant_id: 'de', conversation_id: 'conv_plain', lookup_status: 'known', matched_customer_id: 'c1', caller_phone_e164: '+493023125007', duration_seconds: null, is_test: false, created_at: stamp },
    { id: 'e2', tenant_id: 'de', conversation_id: 'conv_foreign', lookup_status: 'unknown', matched_customer_id: null, duration_seconds: null, is_test: false, created_at: stamp },
    { id: 'e3', tenant_id: 'other', conversation_id: 'conv_other_tenant', lookup_status: 'unknown', matched_customer_id: null, duration_seconds: null, is_test: false, created_at: stamp },
  ];
  // Mitarbeiter nur mit Technik: sieht keine Anrufe ohne Abteilung.
  const staff = fixture();
  staff.tables.voice_call_events = events;
  assertEquals((await (await handleZentrale({ action: 'callbacks_list' }, staff.ctx)).json()).calls, []);
  // Admin: sieht den Anruf ohne Rückruf, nicht aber das Gespräch, das bereits ein Rückruf (auch fremder Abteilung) ist.
  const admin = fixture(ADMIN, ['Admin']);
  admin.tables.voice_call_events = events;
  admin.tables.voice_callback_requests[1].conversation_id = 'conv_foreign';
  admin.tables.customers = [{ id: 'c1', company_name: 'Studio Beispiel', contact_name: null, source_system: 'zoho_eu_1', contact_tenant_id: null }];
  const body = await (await handleZentrale({ action: 'callbacks_list' }, admin.ctx)).json();
  assertEquals(body.calls, [{ id: 'e1', conversation_id: 'conv_plain', created_at: stamp, is_test: false, duration_seconds: null, known: true, phone_e164: '+493023125007', customer_id: 'c1', customer_name: 'Studio Beispiel' }]);
  assertEquals(admin.writes, []);
  // Kunde für den Aufrufer nicht lesbar: kein Name und kein Verweis.
  admin.tables.customers = [];
  const hidden = await (await handleZentrale({ action: 'callbacks_list' }, admin.ctx)).json();
  assertEquals([hidden.calls[0].customer_id, hidden.calls[0].customer_name, hidden.calls[0].known], [null, null, true]);
});
