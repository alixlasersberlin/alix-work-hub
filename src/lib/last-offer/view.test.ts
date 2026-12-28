import { describe, expect, it } from 'vitest';
import { buildRows, canCreate, channelMessages, customerGroupKey, recommendedOffers, sortByCustomer, filterRows, NO_FILTERS, pageOf, reactivationRows, selectedIn, sortByOriginalDate, stats, toggleAll, type LoMessage, type LoOffer, type OriginalRow } from './view';
import { toCsv } from './rules';

const today = new Date(2026, 11, 27);
const orig = (n: number, date: string): OriginalRow => ({ id: `o${n}`, number: `ANG-${n}`, date, customer: `Kunde ${n}`, email: null, customerId: null, net: 1000, tax: 190, gross: 1190, advisor: 'A', device: 'G', country: 'DE' });
const lo = (n: number, patch: Partial<LoOffer> = {}): LoOffer => ({
  id: `l${n}`, lo_number: `LSO-${n}`, is_test: true, original_offer_id: `o${n}`, original_offer_number: `ANG-${n}`, customer_id: null, customer_name: `Kunde ${n}`, customer_email: null, customer_phone: null,
  country: 'DE', device: 'G', advisor: 'A', batch_id: 'b', currency: 'EUR', old_net: 1000, old_tax: 190, old_gross: 1190, existing_discount_gross: 0, extra_discount_net: 100, new_net: 900, new_tax: 171, new_gross: 1071, savings_gross: 119,
  lines: [], reason: 'x', valid_until: '2027-01-01', responsible_user_id: 'u', created_by: 'u', created_at: '2026-12-20T10:00:00Z', status: 'prepared', first_accepted_at: null, opened_at: null, replied_at: null, reply_channel: null,
  followup_state: 'none', followup_due_at: null, followup_note: null, expired_at: null, closed_at: null, outcome: null, close_reason: null, revenue_gross: null, link_revoked_at: null, link_expires_at: '2027-01-10T00:00:00Z', pdf_path: null, ...patch,
});
const msg = (id: string, loId: string, channel: LoMessage['channel'], status: LoMessage['status'], patch: Partial<LoMessage> = {}): LoMessage => ({
  id, lo_offer_id: loId, channel, recipient: 'x', subject: null, body: 'b', status, block_reason: null, provider: 'test', provider_message_id: null, attempt: 1, reserved_at: null,
  accepted_at: ['accepted', 'delivered', 'opened', 'read'].includes(status) ? '2026-12-20T10:00:00Z' : null, delivered_at: null, opened_at: null, read_at: null, failed_at: null, replied_at: null, error: null, created_at: `2026-12-20T10:0${id.length}:00Z`, ...patch,
});

describe('Angebotsübersicht', () => {
  const originals = [orig(1, '2026-12-26'), orig(2, '2026-12-20'), orig(3, '2026-11-01'), orig(4, '2026-12-13')];
  const los = [lo(2, { status: 'sent', first_accepted_at: '2026-12-21T10:00:00Z', followup_state: 'scheduled' }), lo(3, { status: 'followup', first_accepted_at: '2026-12-01T10:00:00Z', followup_state: 'due' }), lo(4, { status: 'failed' })];
  const messages = [msg('a', 'l2', 'email', 'accepted'), msg('bb', 'l2', 'sms', 'failed'), msg('c', 'l4', 'email', 'failed')];
  const rows = buildRows(originals, los, messages, today);

  it('zeigt Alter und Status je Angebot', () => {
    expect(rows.map((r) => [r.age, r.status])).toEqual([[1, 'open'], [7, 'sent'], [56, 'followup'], [14, 'failed']]);
  });
  it('ordnet Datumswerte chronologisch in beiden Richtungen ohne die Ausgangsliste zu ändern', () => {
    expect(sortByOriginalDate(rows, 'asc').map((r) => r.original.id)).toEqual(['o3', 'o4', 'o2', 'o1']);
    expect(sortByOriginalDate(rows, 'desc').map((r) => r.original.id)).toEqual(['o1', 'o2', 'o4', 'o3']);
    expect(rows.map((r) => r.original.id)).toEqual(['o1', 'o2', 'o3', 'o4']);
  });
  it('zeigt fehlende und ungültige Datumswerte zuletzt und erhält die Reihenfolge gleicher Daten', () => {
    const dates = buildRows([orig(1, ''), orig(2, '2026-01-01'), orig(3, 'ungültig'), orig(4, '2026-01-01'), orig(5, '2027-11-27')], [], [], today);
    expect(sortByOriginalDate(dates, 'asc').map((r) => r.original.id)).toEqual(['o2', 'o4', 'o5', 'o1', 'o3']);
    expect(sortByOriginalDate(dates, 'desc').map((r) => r.original.id)).toEqual(['o5', 'o2', 'o4', 'o1', 'o3']);
  });
  it('filtert nach Alter, Status, ausstehender Antwort, fälliger Wiedervorlage und Versandfehler', () => {
    expect(filterRows(rows, { ...NO_FILTERS, minAge: 7 }).map((r) => r.original.number)).toEqual(['ANG-2', 'ANG-3', 'ANG-4']);
    expect(filterRows(rows, { ...NO_FILTERS, minAge: 30 }).map((r) => r.original.number)).toEqual(['ANG-3']);
    expect(filterRows(rows, { ...NO_FILTERS, minAge: 9 }).length).toBe(2);
    expect(filterRows(rows, { ...NO_FILTERS, status: 'open' }).map((r) => r.original.number)).toEqual(['ANG-1']);
    expect(filterRows(rows, { ...NO_FILTERS, awaitingReply: true }).map((r) => r.original.number)).toEqual(['ANG-2', 'ANG-3']);
    expect(filterRows(rows, { ...NO_FILTERS, followupDue: true }).map((r) => r.original.number)).toEqual(['ANG-3']);
    expect(filterRows(rows, { ...NO_FILTERS, sendError: true }).map((r) => r.original.number)).toEqual(['ANG-2', 'ANG-4']);
    expect(filterRows(rows, { ...NO_FILTERS, search: 'kunde 3' }).length).toBe(1);
  });
  it('blättert und wählt einzelne, alle sichtbaren und alle gefilterten Angebote', () => {
    expect(pageOf(rows, 2, 3).map((r) => r.original.number)).toEqual(['ANG-4']);
    let sel = toggleAll(new Set(), pageOf(rows, 1, 3).map((r) => r.original.id));
    expect(sel.size).toBe(3);
    sel = toggleAll(sel, rows.map((r) => r.original.id));
    expect(sel.size).toBe(4);
    sel = toggleAll(sel, rows.map((r) => r.original.id));
    expect(sel.size).toBe(0);
    const filtered = filterRows(rows, { ...NO_FILTERS, minAge: 30 });
    expect(selectedIn(filtered, new Set(['o1', 'o3'])).map((r) => r.original.id)).toEqual(['o3']);
  });
  it('zeigt je Kanal den maßgeblichen Stand und macht Teilfehler sichtbar', () => {
    expect(rows[1].channels.email?.status).toBe('accepted');
    expect(rows[1].channels.sms?.status).toBe('failed');
    expect(channelMessages([msg('a', 'l', 'sms', 'failed'), msg('bb', 'l', 'sms', 'accepted')]).sms?.status).toBe('accepted');
    expect(channelMessages([msg('a', 'l', 'sms', 'accepted'), msg('bb', 'l', 'sms', 'blocked')]).sms?.status).toBe('accepted');
  });
  it('erlaubt ein neues Sonderangebot nur ohne laufendes', () => {
    expect(canCreate(rows[0])).toBe(true);
    expect(canCreate(rows[1])).toBe(false);
    expect(canCreate(buildRows([orig(2, '2026-12-20')], [lo(2, { closed_at: '2026-12-22T00:00:00Z' })], [], today)[0])).toBe(true);
  });
  it('exportiert Reaktivierungen ohne Formelrisiko', () => {
    const csv = toCsv(['x'], reactivationRows(buildRows([orig(2, '2026-12-20')], [lo(2, { reason: '=HYPERLINK("x")' })], [], today)));
    expect(csv).toContain('"\'=HYPERLINK(""x"")"');
    expect(csv).toContain('"900,00"');
  });
});

describe('Kundenweise Angebote und Empfehlung', () => {
  const grouped = buildRows([
    { ...orig(1, '2026-12-01'), customerId: 'a' },
    { ...orig(2, '2026-12-20'), customerId: 'b' },
    { ...orig(3, '2026-12-28'), customerId: 'a' },
  ], [], [], today);
  it('hält Kunden zusammen und zeigt innerhalb immer das neueste zuerst', () => {
    expect(sortByCustomer(grouped, 'desc').map((r) => r.original.id)).toEqual(['o3', 'o1', 'o2']);
    expect(sortByCustomer(grouped, 'asc').map((r) => r.original.id)).toEqual(['o2', 'o3', 'o1']);
    expect(grouped.map((r) => r.original.id)).toEqual(['o1', 'o2', 'o3']);
  });
  it('empfiehlt das neueste, auch wenn der Filter nur ein älteres zeigt', () => {
    const recommended = recommendedOffers(grouped);
    const older = filterRows(grouped, { ...NO_FILTERS, search: 'ANG-1' });
    expect(recommended.get(customerGroupKey(older[0]))?.original.id).toBe('o3');
  });
  it('entscheidet am gleichen Datum über die höhere Angebotsnummer', () => {
    const sameDay = buildRows([{ ...orig(9, '2026-12-28'), customerId: 'a' }, { ...orig(10, '2026-12-28'), customerId: 'a' }], [], [], today);
    expect(recommendedOffers(sameDay).get('customer:a')?.original.id).toBe('o10');
    expect(sortByCustomer(sameDay, 'desc')[0].original.id).toBe('o10');
  });
  it('verbindet weder gleichnamige unterschiedliche Kunden noch fehlende Kunden-IDs', () => {
    const separate = buildRows([orig(1, '2026-12-01'), { ...orig(2, '2026-12-02'), customer: 'Kunde 1' }, { ...orig(3, '2026-12-03'), customerId: 'a', customer: 'Kunde 1' }, { ...orig(4, '2026-12-04'), customerId: 'b', customer: 'Kunde 1' }], [], [], today);
    expect(new Set(separate.map(customerGroupKey)).size).toBe(4);
  });
  it('empfiehlt ohne gültiges Datum nichts und stellt undatierte Angebote nach hinten', () => {
    const undated = buildRows([{ ...orig(1, ''), customerId: 'a' }, { ...orig(2, 'ungültig'), customerId: 'b' }, { ...orig(3, '2026-12-28'), customerId: 'a' }], [], [], today);
    expect(recommendedOffers(undated).has('customer:b')).toBe(false);
    expect(sortByCustomer(undated, 'desc').map((r) => r.original.id)).toEqual(['o3', 'o1', 'o2']);
  });
});

describe('Kennzahlen', () => {
  const los = [
    lo(1, { replied_at: '2026-12-22T00:00:00Z', outcome: 'accepted', revenue_gross: 1071 }),
    lo(2, { followup_state: 'due' }), lo(3, { device: 'H', created_at: '2026-11-01T00:00:00Z' }),
  ];
  const messages = [
    msg('a', 'l1', 'email', 'opened', { delivered_at: 'x', opened_at: 'x' }), msg('bb', 'l1', 'sms', 'delivered', { delivered_at: 'x' }),
    msg('ccc', 'l1', 'sms', 'failed'), msg('d', 'l2', 'email', 'accepted'), msg('ee', 'l3', 'whatsapp', 'blocked'),
  ];
  it('zählt jedes Sonderangebot nur einmal, auch bei mehreren Kanälen', () => {
    const s = stats(los, messages);
    expect(s).toMatchObject({ reactivated: 3, sent: 2, delivered: 1, opened: 1, replied: 1, failed: 1, followupsDue: 1, accepted: 1, revenue: 1071, deliveredRate: 50, replyRate: 50, successRate: 50 });
    expect(s.reactivatedVolume).toBe(3213);
    expect(s.savings).toBe(357);
  });
  it('filtert nach Zeitraum, Gerät und Kanal', () => {
    expect(stats(los, messages, { from: '2026-12-01' }).reactivated).toBe(2);
    expect(stats(los, messages, { device: 'H' }).reactivated).toBe(1);
    expect(stats(los, messages, { channel: 'sms' })).toMatchObject({ reactivated: 1, sent: 1, delivered: 1, opened: 0 });
  });
});
