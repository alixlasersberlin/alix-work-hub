import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleConversion } from './handler.ts';

async function scenario(options: {
  source?: string | null; code?: string; active?: boolean; role?: string;
  mappingError?: boolean; existing?: boolean; hiddenCustomer?: boolean;
} = {}) {
  Deno.env.set('SUPABASE_URL', 'https://conversion.example.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'fixture-public');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'fixture-private');
  const source = options.source === undefined ? 'manual' : options.source;
  const writes: { table: string; body: any }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
      status, headers: { 'Content-Type': 'application/json' },
    });
    const table = url.pathname.split('/').pop() ?? '';
    if (url.pathname === '/auth/v1/user') return json({ id: 'staff-id' });
    if (table === 'user_profiles') return json({ is_active: options.active ?? true,
      account_status: options.active === false ? 'disabled' : 'active', invitation_status: 'accepted', password_reset_required: false });
    if (table === 'user_roles') return json([{ roles: { name: options.role ?? 'Admin' } }]);
    if (table === 'user_tenant_access') return json([{ tenant_id: 'assigned-tenant' }]);
    if (table === 'tenants') return json([{ id: 'assigned-tenant', code: options.code ?? 'DE', zoho_source_system: 'zoho_eu_1' }]);
    if (table === 'source_to_tenant_code') {
      assertEquals(JSON.parse(String(init?.body)), { _source: source });
      return options.mappingError ? json({ message: 'mapping failed' }, 500) : json(source === 'zoho_eu_2' ? 'AT' : 'DE');
    }
    if (table === 'alix_sign_requests') return json({ customer_id: 'customer-id', signed_at: '2026-11-30T12:00:00Z',
      offer_payload: { lines: [{ name: 'Gerät', rate: 1000, quantity: 2, discount_mode: 'pct', discount_value: 10 }], totals: { gross: 1800 } } });
    if (table === 'customers') return json(options.hiddenCustomer ? null : { source_system: source });
    if (table === 'orders' && method === 'GET') {
      assertEquals(url.searchParams.get('source_system'), `eq.${source}`);
      return json(options.existing ? [{ id: 'order-id', customer_id: 'customer-id', source_system: source, order_number: 'AB-2026-04710' }] : []);
    }
    if (method === 'POST' && ['orders', 'order_items', 'auto_az_enqueue'].includes(table)) {
      const body = JSON.parse(String(init?.body));
      writes.push({ table, body });
      if (table === 'orders') return json({ ...body, id: 'order-id' });
      return json(null);
    }
    throw new Error(`Unexpected call: ${method} ${url.pathname}`);
  };
  try {
    const response = await handleConversion(new Request('https://conversion.example.test', {
      method: 'POST', headers: { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' },
      body: JSON.stringify({ offer_number: 'ANG-2026-04710' }),
    }));
    return { status: response.status, data: await response.json(), writes };
  } finally { globalThis.fetch = original; }
}

Deno.test('manual customer converts for assigned DE staff, preserving source and discounts', async () => {
  const result = await scenario();
  assertEquals(result.status, 200);
  assertEquals(result.data.order_id, 'order-id');
  assertEquals(result.writes.map(w => w.table), ['orders', 'order_items', 'auto_az_enqueue']);
  assertEquals(result.writes[0].body.source_system, 'manual');
  assertEquals(result.writes[1].body[0].amount, 1800);
  assertEquals(result.writes[1].body[0].discount, 200);
});
Deno.test('repeat conversion returns existing manual order without child or scheduling writes', async () => {
  const result = await scenario({ existing: true });
  assertEquals(result.status, 200);
  assertEquals(result.data.already, true);
  assertEquals(result.writes, []);
});
Deno.test('DE Zoho customers retain conversion access', async () => {
  assertEquals((await scenario({ source: 'zoho_eu_1' })).status, 200);
});
Deno.test('AT customers convert only for assigned AT staff', async () => {
  assertEquals((await scenario({ source: 'zoho_eu_2', code: 'AT' })).status, 200);
});
Deno.test('DE staff cannot convert AT customers', async () => {
  const result = await scenario({ source: 'zoho_eu_2' });
  assertEquals(result.status, 403);
  assertEquals(result.writes, []);
});
Deno.test('AT-only staff cannot convert internal DE customers', async () => {
  const result = await scenario({ code: 'AT' });
  assertEquals(result.status, 403);
  assertEquals(result.writes, []);
});
Deno.test('failed tenant mapping denies conversion without writes', async () => {
  const result = await scenario({ mappingError: true });
  assertEquals(result.status, 403);
  assertEquals(result.writes, []);
});
Deno.test('unreadable customer cannot be converted', async () => {
  const result = await scenario({ hiddenCustomer: true });
  assertEquals(result.status, 403);
  assertEquals(result.writes, []);
});
Deno.test('inactive staff cannot convert offers', async () => {
  const result = await scenario({ active: false });
  assertEquals(result.status, 403);
  assertEquals(result.writes, []);
});
Deno.test('read-only staff cannot convert offers', async () => {
  const result = await scenario({ role: 'Read Only' });
  assertEquals(result.status, 403);
  assertEquals(result.writes, []);
});
Deno.test('conversion requires a real session', async () => {
  const response = await handleConversion(new Request('https://conversion.example.test', {
    method: 'POST', body: JSON.stringify({ offer_number: 'ANG-2026-04710' }),
  }));
  assertEquals(response.status, 401);
});