/**
 * Wiederholbarer Testlauf für Bankimport-Prüfhinweise.
 * Start: bun run test:bankhinweise
 *
 * Arbeitet ausschließlich mit künstlichen Auszugszeilen und einem Postausgang im Arbeitsspeicher.
 * Jeder Netzwerk- oder Datenbankzugriff lässt den Lauf fehlschlagen: Es können keine echten
 * E-Mails, Importe, Zahlungsbuchungen oder Mahnungen entstehen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eventId, notifyReview, RECIPIENT, type ReviewSummary } from '../../../supabase/functions/bank-import-notify/rules';
import { sendReview } from '../../../supabase/functions/bank-import-notify/send';
import { importReviewSummary } from './importNotification';
import { applyMapping, duplicateHash, guessMapping, parseDelimited } from './parse';
import type { ParseResult } from './types';

const outside = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: new Proxy({}, { get(_t, key) {
    outside.calls.push(`Datenbank:${String(key)}`);
    throw new Error('Testlauf: Zugriff auf die echte Datenbank ist gesperrt');
  } }),
}));

const ACCOUNT = '00000000-0000-4000-8000-000000000001';
const FINGERPRINT = 'a'.repeat(64);
// Frei erfundene Angaben; keine echten Kunden, Konten oder Rechnungen.
const PRIVATE = ['Testkundin Alpha', 'Testkunde Beta', 'Testkunde Gamma', 'DE00TEST0000000000001',
  'DE00TEST0000000000002', 'TEST-RE-0001', 'TEST-RE-0002', '111,11', '222,22', '333,33'];
const HEADER = 'Buchungsdatum;Wertstellung;Betrag;Währung;Name;IBAN;Buchungstext;Verwendungszweck';
const FINDINGS_CSV = [HEADER,
  '28.12.2026;28.12.2026;111,11;EUR;Testkundin Alpha;DE00TEST0000000000001;Gutschrift;TEST-RE-0001',
  '28.12.2026;28.12.2026;-222,22;EUR;Testkunde Beta;DE00TEST0000000000002;REJECT;TEST-RE-0002',
  '28.12.2026;28.12.2026;-333,33;EUR;Testkunde Gamma;DE00TEST0000000000002;Lastschrift;Rücklastschrift TEST-RE-0002',
  ';;111,11;EUR;Testkundin Alpha;DE00TEST0000000000001;Gutschrift;ohne Datum',
].join('\n');
const CLEAN_CSV = [HEADER,
  '28.12.2026;28.12.2026;111,11;EUR;Testkundin Alpha;DE00TEST0000000000001;Gutschrift;TEST-RE-0001',
].join('\n');

interface Mail { id: string; to: string; text: string }
/** Künstlicher Bestand, Reservierungen und abgefangener Postausgang eines Laufs. */
function sandbox(sendFails = false) {
  const reserved = new Set<string>();
  const outbox: Mail[] = [];
  const finished: { id: string; accepted: boolean }[] = [];
  return { outbox, finished, stock: new Set<string>(), deps: {
    claim: async (id: string) => { if (reserved.has(id)) return false; reserved.add(id); return true; },
    send: async (id: string, text: string) => {
      if (sendFails) throw new Error('künstlicher Versandfehler');
      outbox.push({ id, to: RECIPIENT, text });
      return { accepted: true, status: 200 };
    },
    finish: async (id: string, r: { accepted: boolean }) => { finished.push({ id, accepted: r.accepted }); },
  } };
}
/** Derselbe Weg wie in der Importvorschau: einlesen, zählen, Vorgang bilden, Hinweis auslösen. */
async function preview(csv: string, box: ReturnType<typeof sandbox>, fileName = 'Testauszug.csv') {
  const { headers, rows } = parseDelimited(csv);
  const txs = applyMapping(rows, guessMapping(headers));
  const duplicates = new Set<number>();
  for (const [i, tx] of txs.entries()) {
    if (!tx.invalid && box.stock.has(await duplicateHash(tx, ACCOUNT))) duplicates.add(i);
  }
  const result = { format: 'csv', warnings: [], requiresReview: false } as unknown as ParseResult;
  const summary: ReviewSummary = importReviewSummary(result, txs, duplicates, new Set(), fileName);
  const id = await eventId(ACCOUNT, FINGERPRINT, summary);
  return { txs, summary, id, outcome: await notifyReview(id, summary, box.deps) };
}

describe('Wiederholbarer Testlauf: Bankimport-Prüfhinweise mit abgefangenem Versand', () => {
  beforeEach(() => {
    outside.calls.length = 0;
    const blocked = (name: string) => () => {
      outside.calls.push(name);
      throw new Error(`Testlauf: ${name} ist gesperrt`);
    };
    vi.stubGlobal('fetch', blocked('Netzwerk'));
    vi.stubGlobal('XMLHttpRequest', blocked('Netzwerk'));
    vi.stubGlobal('WebSocket', blocked('Netzwerk'));
    // jsdom does not expose Deno's AbortSignal.timeout; the transport stays intercepted.
    vi.stubGlobal('AbortSignal', { timeout: vi.fn(() => new AbortController().signal) });
  });
  afterEach(() => {
    // Gilt für jeden Fall: nichts hat den Testlauf verlassen.
    expect(outside.calls).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('fängt genau einen Hinweis an die Buchhaltung ab und nennt nur Prüfzähler', async () => {
    const box = sandbox();
    const run = await preview(FINDINGS_CSV, box);
    expect(run.summary).toEqual({ rows: 4, duplicates: 0, invalid: 1, reviewRows: 0, returnDebits: 2,
      parserWarnings: 0, requiresReview: false, partial: false });
    expect(run.outcome.state).toBe('accepted');
    expect(box.outbox).toHaveLength(1);
    expect(box.outbox[0].to).toBe('buchhaltung@alix-operation.de');
    expect(box.outbox[0].text).toContain('Rückbelastungen zur Prüfung: 2');
    expect(box.outbox[0].text).toContain('Ungültige Zeilen: 1');
    for (const secret of PRIVATE) expect(box.outbox[0].text).not.toContain(secret);
    expect(box.finished).toEqual([{ id: run.id, accepted: true }]);
  });

  it('liefert bei jeder Wiederholung in frischer Umgebung dasselbe Ergebnis', async () => {
    const first = sandbox(); const second = sandbox();
    const a = await preview(FINDINGS_CSV, first); const b = await preview(FINDINGS_CSV, second);
    expect(b.id).toBe(a.id);
    expect(second.outbox).toEqual(first.outbox);
  });

  it('versendet dieselbe Vorschau in derselben Umgebung kein zweites Mal', async () => {
    const box = sandbox();
    await preview(FINDINGS_CSV, box);
    expect((await preview(FINDINGS_CSV, box)).outcome.state).toBe('already_attempted');
    expect(box.outbox).toHaveLength(1);
  });

  it('löst für eine unauffällige Vorschau keinen Hinweis aus', async () => {
    const box = sandbox();
    expect((await preview(CLEAN_CSV, box)).outcome.state).toBe('no_findings');
    expect(box.outbox).toEqual([]); expect(box.finished).toEqual([]);
  });

  it('meldet Dubletten gegen den künstlichen Bestand und einen Teilauszug als neue Hinweise', async () => {
    const box = sandbox();
    const { txs } = await preview(CLEAN_CSV, box);
    box.stock.add(await duplicateHash(txs[0], ACCOUNT));
    const dup = await preview(CLEAN_CSV, box);
    expect(dup.summary.duplicates).toBe(1);
    const partial = await preview(CLEAN_CSV, sandbox(), 'Testauszug-gefiltert.csv');
    expect(partial.summary.partial).toBe(true);
    expect([dup.outcome.state, partial.outcome.state]).toEqual(['accepted', 'accepted']);
    expect(partial.id).not.toBe(dup.id);
  });

  it('wiederholt einen fehlgeschlagenen Versand nicht', async () => {
    const box = sandbox(true);
    const run = await preview(FINDINGS_CSV, box);
    expect(run.outcome.state).toBe('unconfirmed');
    expect((await preview(FINDINGS_CSV, box)).outcome.state).toBe('already_attempted');
    expect(box.outbox).toEqual([]);
    expect(box.finished).toEqual([{ id: run.id, accepted: false }]);
  });

  it('prüft den echten Versandadapter ausschließlich mit abgefangenem Transport', async () => {
    const transport = vi.fn(async () => new Response(JSON.stringify({ id: 'synthetic-mail-id' }), { status: 200 }));
    const box = sandbox();
    const run = await preview(FINDINGS_CSV, box);
    const result = await sendReview(run.id, box.outbox[0].text, 'synthetic-gateway', 'synthetic-connection', transport);
    expect(result).toEqual({ accepted: true, status: 200, providerId: 'synthetic-mail-id' });
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://connector-gateway.lovable.dev/resend/emails');
    expect(options.method).toBe('POST');
    expect(AbortSignal.timeout).toHaveBeenCalledWith(15000);
    expect(options.headers).toMatchObject({ 'Idempotency-Key': `bank-review-${run.id}` });
    const mail = JSON.parse(options.body as string);
    expect(mail.to).toEqual(['buchhaltung@alix-operation.de']);
    expect(mail.from).toBe('Alix Lasers ® <noreply@alixwork.de>');
    expect(mail.headers).toEqual({ 'X-Alix-No-System-Copies': '1' });
    expect(mail.cc).toBeUndefined(); expect(mail.bcc).toBeUndefined(); expect(mail.attachments).toBeUndefined();
    for (const secret of PRIVATE) expect(mail.text).not.toContain(secret);
  });

  it.each([{}, { id: '' }, { id: '   ' }, null])('wertet eine Antwort ohne Versandkennung nicht als Annahme: %j', async body => {
    const transport = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    expect((await sendReview('synthetic-id', 'Künstlicher Prüfhinweis', 'test', 'test', transport)).accepted).toBe(false);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('wiederholt eine Anbieterablehnung nicht und erhält ihren Status', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const transport = vi.fn(async () => new Response('synthetic rejection', { status: 403 }));
      expect(await sendReview('synthetic-id', 'Künstlicher Prüfhinweis', 'test', 'test', transport))
        .toEqual({ accepted: false, status: 403, details: 'synthetic rejection' });
      expect(transport).toHaveBeenCalledTimes(1);
    } finally { log.mockRestore(); }
  });

  it.each(['accepted', 'unconfirmed'] as const)('zeigt bei Wiederholung den bisherigen Status %s ohne Versand', async previousState => {
    const box = sandbox();
    const first = await preview(FINDINGS_CSV, box);
    const send = vi.fn(box.deps.send);
    const outcome = await notifyReview(first.id, first.summary, { ...box.deps, send,
      previous: async () => previousState });
    expect(outcome).toEqual({ state: 'already_attempted', previousState });
    expect(send).not.toHaveBeenCalled();
  });

  it('schlägt fehl, sobald etwas den Testlauf verlassen will', async () => {
    expect(() => fetch('https://example.invalid')).toThrow('gesperrt');
    const { supabase } = await import('@/integrations/supabase/client');
    expect(() => supabase.from('bank_transactions')).toThrow('gesperrt');
    expect(outside.calls).toEqual(['Netzwerk', 'Datenbank:from']);
    outside.calls.length = 0;
  });
});
