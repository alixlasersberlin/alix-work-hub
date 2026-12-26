// ECHTE DATENBANK (lokal, Wegwerf): die Testbranch-Funktion (testbranch/entry.ts) Ende zu Ende – signierte Anfragen wie von der eAnamnese-Testumgebung,
// echte SQL-Buchung mit Nummernkreis, Attrappe statt Mailanbieter, ausgehend nur die eAnamnese-Test-Origin. Kein Netz nach außen.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { createTestbranchHandler, MARKER_KEY, TESTBRANCH_ORIGIN, TESTBRANCH_REF } from '../../testbranch/entry.ts';
import { addMonths } from '../../src/schedule.ts';
import { BASE, KEYS, signedHeaders } from '../../src/wire.ts';
import { contractEvent, paymentEvent } from '../helpers.ts';
import { text } from '../pdf_text.ts';
import { party, pgWorld, SECRETS } from './pg_world.ts';

const EA = 'https://eanamnese-test.example.invalid', CRON = 'FAKE-TEST-ONLY-cron-00000000000000000000';
Deno.test({ name: 'Testbranch-Funktion Ende zu Ende: Vorabprüfung → Direktstart mit bezahlter Rechnung → Folgemonat mit vorgegebenem Datum → Zahlungsanforderung → Zahlung; Mail nur Attrappe; kein fremder Netzaufruf', sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const w = await pgWorld();
  try {
    const vars: Record<string, string> = { ...SECRETS, SUPABASE_URL: TESTBRANCH_ORIGIN, SUPABASE_SERVICE_ROLE_KEY: 'FAKE-TEST-ONLY', EANAMNESE_SS_OWN_ORIGIN: TESTBRANCH_ORIGIN, EANAMNESE_SS_EA_ORIGIN: EA, CRON_SECRET: CRON };
    const out: { url: string; keyId: string | null; body: any }[] = [], logs: string[] = [];
    const fetcher = ((input: string | URL | Request, init?: RequestInit) => {
      out.push({ url: String(input), keyId: new Headers(init?.headers).get('x-ea-ss-key-id'), body: init?.body ? JSON.parse(new TextDecoder().decode(init.body as ArrayBuffer)) : null });
      return Promise.resolve(Response.json({ status: 'accepted' }));
    }) as typeof fetch;
    const marker = async () => { const r = await w.one(`select value from app_settings where key = $1`, [MARKER_KEY]); return !!r && JSON.parse(r.value).ref === TESTBRANCH_REF; };
    const h = createTestbranchHandler((n) => vars[n], { rpc: w.rpc, fetch: fetcher, marker, log: (l) => logs.push(l) });
    const send = async (path: string, body: Record<string, unknown> | null, key = 'ss-in-production-v1') => {
      const full = `${BASE}${path}`, bytes = body ? new TextEncoder().encode(JSON.stringify(body)) : new Uint8Array();
      const headers = await signedHeaders(SECRETS[KEYS[key].secret], { keyId: key, method: body ? 'POST' : 'GET', origin: TESTBRANCH_ORIGIN, path: full, timestamp: String(Math.floor(Date.now() / 1000)), nonce: crypto.randomUUID(), eventId: body ? String(body.event_id) : '', body: bytes });
      // Die Laufzeit übergibt den Pfad ohne /functions/v1.
      const res = await h(new Request(`${TESTBRANCH_ORIGIN}${full.replace('/functions/v1', '')}`, { method: body ? 'POST' : 'GET', headers, body: body ? bytes : undefined }));
      return { status: res.status, body: await res.json() as Record<string, any> };
    };
    const internal = async (path: string, body: unknown) => h(new Request(`${TESTBRANCH_ORIGIN}/eanamnese-api/v1/selfservice/internal/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${CRON}` }, body: JSON.stringify(body) }));

    // Ohne Markierung der Datenbank arbeitet die Funktion nicht.
    const p = party({ company_name: 'Testbranch Studio (Test) GmbH', invoice_email: 'rechnung@tb-studio.example', postal_code: '00042', vat_id: 'DE999999999' });
    const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
    const verification = { email: { method: 'otp', address: p.invoice_email, verified_at: iso(Date.now() - 600_000) }, company: { method: 'vies', reference: 'VIES-TEST-0001', verified_at: iso(Date.now() - 600_000) } };
    const pre = { version: 'ea-selfservice-v1', event_type: 'customer.preflight', event_id: crypto.randomUUID(), studio_id: 'studio-tb', tariff_code: 'booking-anamnesis', checkout_mode: 'direct', billing_party: p, verification };
    assertEquals((await send('/preflights', pre)).body.error.fields, ['DATABASE_MARKER']);
    await w.sql`insert into app_settings (key, value) values (${MARKER_KEY}, ${JSON.stringify({ ref: TESTBRANCH_REF })})`;
    await w.sql`update number_ranges set prefix = 'TB-KD' where code = 'customer'`;
    await w.sql`insert into invoice_number_ranges (period, start_value, digits) select to_char(d, 'YYYY-MM'), 900001, 6 from generate_series(date '2026-12-01', date '2029-12-01', interval '1 month') d`;

    const allowed = await send('/preflights', pre);
    assertEquals([allowed.status, allowed.body.payment_release, allowed.body.customer_created, allowed.body.preflight_id, allowed.body.verification], [200, 'allowed', true, pre.event_id, { email: 'verified', company: 'verified' }]);
    assert(/^TB-KD-\d{4}-\d{5}$/.test(allowed.body.alixwork_customer_number), allowed.body.alixwork_customer_number);
    assertEquals((await send(`/preflights/${pre.event_id}`, null)).body.payment_release, 'allowed');
    // Nicht belegbare USt-IdNr. → Prüfliste, keine Freigabe, kein Kunde.
    const unknown = await send('/preflights', { ...pre, event_id: crypto.randomUUID(), studio_id: 'studio-tb-2', billing_party: { ...p, company_name: 'Anderes Studio (Test) GmbH', invoice_email: 'rechnung@tb-zwei.example', postal_code: '00043', street: 'Nebenweg 9', vat_id: 'DE123456789' },
      verification: { ...verification, email: { ...verification.email, address: 'rechnung@tb-zwei.example' } } });
    assertEquals([unknown.body.payment_release, unknown.body.reason, await w.count('customers')], ['blocked', 'COMPANY_NOT_VERIFIED', 1]);

    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()), order = 'tb-direct-1', tariff = 'booking-anamnesis';
    const ev = contractEvent(order, tariff, 'direct', today);
    ev.studio_id = 'studio-tb'; ev.billing_party = { ...p, alixwork_customer_number: allowed.body.alixwork_customer_number };
    const now = iso(Date.now()); ev.accepted_at = now; ev.payment!.paid_at = now;
    const contract = await send('/contracts', ev as never);
    assertEquals([contract.status, contract.body.invoice?.status, contract.body.invoice?.payment, contract.body.invoice?.delivery], [201, 'issued', 'paid', 'sent'], JSON.stringify(contract.body));
    assert(/^RE-\d{4}-\d{2}-9\d{5}$/.test(contract.body.invoice.number), contract.body.invoice.number);
    const mail = await w.one(`select status, provider_message_id from email_send_log where template = 'eanamnese-selfservice-invoice'`);
    assertEquals([mail.status, mail.provider_message_id.startsWith('testbranch-fake-'), logs.length, out.length], ['sent', true, 1, 0]);
    assert(!logs.join('\n').includes(p.invoice_email));

    // Folgemonat mit vorgegebenem Datum: Vorschau ändert nichts; echter Lauf erstellt genau eine Rechnung und sendet genau eine Anforderung an die eAnamnese-Test-Origin.
    const next = addMonths(today, 1);
    const dry = await (await internal('run', { today: next })).json();
    assertEquals([dry.dry_run, dry.items[0].result, await w.count('zoho_invoices')], [true, 'would_create', 1]);
    const run = await (await internal('run', { today: next, dry_run: false })).json();
    assertEquals([run.created, run.items[0].collection, await w.count('zoho_invoices'), out.length, out[0].url, out[0].keyId, out[0].body.collection_id, out[0].body.gross_minor],
      [1, 'accepted', 2, 1, `${EA}/functions/v1/selfservice-alixwork-collect/payment-collections`, 'ss-out-production-v1', `col:${order}:${next}`, 3386]);
    await internal('run', { today: next, dry_run: false });
    assertEquals([await w.count('zoho_invoices'), out.length], [2, 1]);
    const paid = await send('/payments', { ...paymentEvent(order, tariff, 'direct', today, 1, 'succeeded'), occurred_at: now, collection_id: out[0].body.collection_id, invoice_id: out[0].body.invoice_id } as never);
    assertEquals([paid.status, paid.body.outcome], [200, 'booked']);
    assertEquals([await w.count('finance_transactions'), await w.count('zoho_invoices', `payment_status = 'paid' and balance = 0`), await w.count('email_send_log', `provider_message_id not like 'testbranch-fake-%'`)], [2, 2, 0]);

    // Sichtprüfung der Kartenrechnung ohne Mail.
    const pdf = await internal('pdf', { invoice_id: out[0].body.invoice_id });
    const flat = (await text(new Uint8Array(await pdf.arrayBuffer()))).flat;
    assertEquals([pdf.status, pdf.headers.get('content-type')], [200, 'application/pdf']);
    for (const needle of ['BEZAHLT per Karte', 'EA-PRO', 'Alix Lasers GmbH', 'Zeppelinstraße 3']) assert(flat.includes(needle), needle);
    assert(!/IBAN|überweisen Sie/.test(flat));
    // Sandbox-Schlüssel bleibt Simulation; ausgehend wurde ausschließlich die eAnamnese-Test-Origin angesprochen.
    assertEquals((await send(`/contracts/${order}`, null, 'ss-in-sandbox-v1')).status, 404);
    assert(out.every((o) => o.url.startsWith(`${EA}/`)));
  } finally { await w.close(); }
} });
