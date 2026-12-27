import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { invoiceMailData, sendInvoice, sendPendingInvoices } from './invoice-mail.ts';

const invoice = () => ({ id: '00000000-0000-4000-8000-000000000001', invoice_number: 'RE-TEST', source_system: 'internal', status: 'sent', currency: 'EUR', total: 35.64, balance: 35.64, due_date: '2026-12-27',
  raw_data: { created_from: 'mediapaket_website', subtotal: 29.95, tax_amount: 5.69, tax_rate: 19, line_items: [{ name: 'Erstellung Webseite', amount: 0, quantity: 1 }, { name: 'Jahresgebühr Domain', description: 'Leistungszeitraum', amount: 29.95, quantity: 1 }] } });
function fake(options: { queued?: boolean; missingPdf?: boolean; failPdf?: boolean; failLog?: boolean; failTransition?: boolean } = {}) {
  let queued = options.queued !== false; const transitions: string[] = []; const logs: any[] = []; const filters: any[] = [];
  const db = {
    rpc: async (name: string, args: any) => {
      if (name === 'mpw_mail_claim') { if (!queued) return { data: null }; queued = false; return { data: { claim: 'claim', invoice: invoice(), recipient: 'internal@example.test' } }; }
      transitions.push(args.p_status); return { data: !(options.failTransition && args.p_status === 'sending') };
    },
    storage: { from: () => ({ download: async () => options.failPdf ? { error: { statusCode: 503, message: 'unavailable' } } : options.missingPdf ? { error: { statusCode: 404, message: 'not found' } } : { data: new Blob(['%PDF-test']) }, upload: async () => ({}) }) },
    from: () => {
      const chain: any = { insert: (value: any) => { logs.push(value); return chain; }, update: () => chain, select: () => chain,
        single: async () => options.failLog ? { error: true } : { data: { id: 'log' } },
        eq: (...args: any[]) => { filters.push(args); return chain; }, lt: (...args: any[]) => { filters.push(args); return chain; }, order: () => chain,
        limit: async () => ({ data: [] }), then: (resolve: any) => Promise.resolve({}).then(resolve) };
      return chain;
    },
  };
  return { db, transitions, logs, filters };
}
async function withKeys(fn: () => Promise<void>) {
  const names = ['LOVABLE_API_KEY', 'RESEND_API_KEY']; const old = names.map(n => Deno.env.get(n));
  names.forEach(n => Deno.env.set(n, 'synthetic-test-only'));
  try { await fn(); } finally { names.forEach((n, i) => old[i] === undefined ? Deno.env.delete(n) : Deno.env.set(n, old[i]!)); }
}
Deno.test('Mediapaket-Mail: gespeicherte Nettopreise, Steuer und vollständige Positionen', () => {
  const data = invoiceMailData(invoice(), 'internal@example.test');
  assertEquals(data.prepared.snapshot.net, 29.95); assertEquals(data.prepared.snapshot.tax, 5.69); assertEquals(data.prepared.snapshot.total, 35.64);
  assert(data.prepared.snapshot.items[1].name.includes('Leistungszeitraum'));
  for (const inv of [{ ...invoice(), source_system: 'zoho_eu_2' }, { ...invoice(), status: 'draft' }]) {
    let rejected = false; try { invoiceMailData(inv, 'internal@example.test'); } catch { rejected = true; } assert(rejected);
  }
  let rejected = false; try { invoiceMailData(invoice(), ''); } catch { rejected = true; } assert(rejected);
});
Deno.test('Sofortversand: genau ein Anbieteraufruf, archiviertes PDF, danach kein Doppelversand', () => withKeys(async () => {
  const f = fake(); let sends = 0;
  const io = { render: async () => { throw new Error('existing original must be used'); }, fetch: async (_url: any, init: any) => {
    sends++; assertEquals(f.transitions, ['sending']); const body = JSON.parse(init.body);
    assertEquals(body.attachments[0].content, btoa('%PDF-test')); assertEquals(body.to, ['internal@example.test']);
    assertEquals(init.headers['Idempotency-Key'], `mediapaket-invoice-${invoice().id}`);
    return Response.json({ id: 'synthetic-provider' });
  } };
  assertEquals(await sendInvoice(f.db, invoice().id, io), 'sent');
  assertEquals(await sendInvoice(f.db, invoice().id, io), 'skipped'); assertEquals(sends, 1); assertEquals(f.transitions, ['sending', 'sent']);
}));
Deno.test('Kein Versand ohne PDF, Archiv oder gesicherte Versandsperre', () => withKeys(async () => {
  for (const options of [{ failPdf: true }, { failLog: true }, { failTransition: true }]) {
    const f = fake(options); let sends = 0;
    assertEquals(await sendInvoice(f.db, invoice().id, { render: async () => new Uint8Array(), fetch: async () => { sends++; return Response.json({ id: 'x' }); } }), 'pending');
    assertEquals(sends, 0);
  }
}));
Deno.test('Neue Rechnung: fehlendes Original wird vor dem Versand erzeugt und archiviert', () => withKeys(async () => {
  const f = fake({ missingPdf: true }); let renders = 0, sends = 0;
  const status = await sendInvoice(f.db, invoice().id, { render: async (prepared) => { renders++; assertEquals(prepared.snapshot.net, 29.95); return new TextEncoder().encode('%PDF-new-original'); },
    fetch: async (_url, init) => { sends++; assertEquals(JSON.parse(String(init?.body)).attachments[0].content, btoa('%PDF-new-original')); return Response.json({ id: 'synthetic-provider' }); } });
  assertEquals(status, 'sent'); assertEquals(renders, 1); assertEquals(sends, 1);
}));
Deno.test('Unbestätigte Annahme: keine automatische Wiederholung', () => withKeys(async () => {
  for (const response of [() => { throw new Error('timeout'); }, () => new Response('', { status: 503 }), () => Response.json({})]) {
    const f = fake(); let sends = 0; const io = { render: async () => new Uint8Array(), fetch: async () => { sends++; return response(); } };
    assertEquals(await sendInvoice(f.db, invoice().id, io), 'uncertain');
    assertEquals(await sendInvoice(f.db, invoice().id, io), 'skipped'); assertEquals(sends, 1); assertEquals(f.transitions, ['sending', 'uncertain']);
  }
}));
Deno.test('Jahreslauf verarbeitet nur vorgemerkte neue Rechnungen, begrenzt auf zehn', async () => {
  const f = fake(); assertEquals(await sendPendingInvoices(f.db), { processed: 0, accepted: 0, statuses: [] });
  assert(f.filters.some(([field, value]) => field === 'raw_data->media_mail->>status' && value === 'pending'));
  assert(f.filters.some(([field, value]) => field === 'raw_data->media_mail->>attempts' && value === '3'));
});