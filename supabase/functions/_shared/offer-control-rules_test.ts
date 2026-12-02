import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  ageHours, berlinDate, closingRates, closureReason, dailyReportKey, DEFAULT_SETTINGS, dueReminderStage,
  employeeSummary, groupByEmployee, inventoryAnalysis, isDailyReportWindow, isEscalationDue, isMonitored,
  normalizeAdvisorName, nextReminderAt, reminderKey, reminderSendDecision, remindersToSend, resolveResponsible,
  SIMULATION_AGES, sortReportRows, toReportRow, totalsByCurrency, urgency, type OfferLike, type ReportOffer,
} from './offer-control-rules.ts';

const NOW = new Date('2026-12-02T10:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const open = (h: number, extra: Partial<OfferLike> = {}): OfferLike =>
  ({ id: 'o1', status: 'draft', approval_status: 'approved', created_at: hoursAgo(h), ...extra });
const gate = { serviceActive: true, emergencyStop: false, productionReleased: true, testMode: false };

Deno.test('1 Freigegebenes offenes Angebot wird überwacht', () => assert(isMonitored(open(1))));
Deno.test('2 Nicht freigegebene Entwürfe werden nicht überwacht', () => {
  assertEquals(closureReason(open(1, { approval_status: 'pending' })), 'not_released');
});
Deno.test('3–5 Erinnerungsstufen genau bei 24/48/72 Stunden (Simulation)', () => {
  const stages = SIMULATION_AGES.map((h) => dueReminderStage(h));
  assertEquals(stages, [0, 1, 1, 2, 2, 3, 3, 3]);
});
Deno.test('6 Eskalation ab 72 Stunden', () => {
  assertEquals(isEscalationDue(71.99), false);
  assertEquals(isEscalationDue(72), true);
});
Deno.test('Bearbeitung setzt Frist nicht zurück: Alter ab created_at', () => {
  assertEquals(Math.round(ageHours(hoursAgo(50), NOW)), 50);
  assertEquals(nextReminderAt(hoursAgo(50), NOW), new Date(new Date(hoursAgo(50)).getTime() + 72 * 3_600_000).toISOString());
  assertEquals(nextReminderAt(hoursAgo(80), NOW), null);
});
Deno.test('Nach Ausfall nur die höchste fällige Stufe, keine Mailserie', () => {
  assertEquals(remindersToSend(80, []), [3]);
  assertEquals(remindersToSend(80, [3]), []);
  assertEquals(remindersToSend(30, [1]), []);
});
Deno.test('7/8 Gruppierung strikt nach Mitarbeiter-ID', () => {
  const g = groupByEmployee([{ employeeId: 'a' }, { employeeId: 'b' }, { employeeId: 'a' }, { employeeId: null }]);
  assertEquals(g.get('a')?.length, 2);
  assertEquals(g.get('b')?.length, 1);
  assertEquals(g.get(null)?.length, 1);
});

const ro = (n: string, h: number, value: number, extra: Partial<ReportOffer> = {}): ReportOffer => ({
  id: n, offerNumber: n, customerName: 'K', device: 'G', value, currency: 'EUR', createdAt: hoursAgo(h),
  lastContactAt: null, callbackAt: null, status: 'offen', ...extra,
});

Deno.test('9 Werte je Währung, keine Vermischung', () => {
  assertEquals(totalsByCurrency([{ value: 10.1, currency: 'EUR' }, { value: 5, currency: 'CHF' }, { value: 0.2, currency: 'eur' }]), { EUR: 10.3, CHF: 5 });
});
Deno.test('10 Sortierung: älteste zuerst, bei gleichem Alter höchster Wert', () => {
  const rows = [ro('A', 80, 100), ro('B', 100, 50), ro('C', 80.4, 900)].map((r) => toReportRow(r, NOW));
  assertEquals(sortReportRows(rows).map((r) => r.offerNumber), ['B', 'C', 'A']);
});
Deno.test('11 Kennzeichnung ohne Kontakt und überfälliger Rückruf', () => {
  const r = toReportRow(ro('A', 80, 1, { callbackAt: hoursAgo(1) }), NOW);
  assert(r.noContact && r.callbackOverdue);
  assert(r.label.includes('Kein Kundenkontakt') && r.label.includes('Rückruf überfällig'));
});
Deno.test('Farben: grün/gelb/orange/rot/dunkelrot', () => {
  assertEquals([urgency(10, true), urgency(10, false), urgency(48, true), urgency(72, true), urgency(168, true)],
    ['gruen', 'gelb', 'orange', 'rot', 'dunkelrot']);
});
Deno.test('Sammelbericht: nur Angebote ≥72 h in Tabelle, Kennzahlen korrekt', () => {
  const { summary, escalated } = employeeSummary([ro('A', 10, 100), ro('B', 80, 200, { lastContactAt: hoursAgo(2) }), ro('C', 200, 300)], NOW);
  assertEquals(escalated.map((r) => r.offerNumber), ['C', 'B']);
  assertEquals(summary.openCount, 3);
  assertEquals(summary.openTotals, { EUR: 600 });
  assertEquals(summary.escalatedTotals, { EUR: 500 });
  assertEquals([summary.withoutContact, summary.withContact], [1, 1]);
  assertEquals(summary.oldest?.offerNumber, 'C');
});
Deno.test('12 Täglicher Bericht ab 08:00 Berlin, eine Kennung je Tag', () => {
  assertEquals(isDailyReportWindow(new Date('2026-12-02T06:59:00Z')), false); // 07:59 MEZ
  assertEquals(isDailyReportWindow(new Date('2026-12-02T07:00:00Z')), true);  // 08:00 MEZ
  assertEquals(isDailyReportWindow(new Date('2026-07-02T06:00:00Z')), true);  // 08:00 MESZ
  assertEquals(berlinDate(new Date('2026-12-02T23:30:00Z')), '2026-12-03');
  assertEquals(dailyReportKey('e1', '2026-12-03'), 'employee:e1:DAILY_REPORT:2026-12-03');
});
Deno.test('13–16 Angenommen, abgelehnt, storniert, umgewandelt beenden die Überwachung', () => {
  assertEquals(closureReason(open(1, { accepted_at: NOW.toISOString() })), 'accepted');
  assertEquals(closureReason(open(1, { signed_at: NOW.toISOString() })), 'accepted');
  assertEquals(closureReason(open(1, { status: 'order' })), 'status_closed');
  assertEquals(closureReason(open(1, { declined_at: NOW.toISOString() })), 'declined');
  assertEquals(closureReason(open(1, { status: 'storniert' })), 'status_closed');
  assertEquals(closureReason(open(1, { outcome: 'verloren' })), 'outcome_closed');
});
Deno.test('„inaktiv“ markierte Angebote werden wieder überwacht (Nutzerentscheid)', () => {
  assertEquals(closureReason(open(1, { outcome: 'inaktiv' })), null);
  assertEquals(closureReason(open(1, { outcome: 'inaktiv' }), { ...DEFAULT_SETTINGS, treatInactiveAsClosed: true }), 'inactive');
});
Deno.test('17/18 Zuständigkeit: Neuzuordnung vor Name, inaktive und fehlende Zuordnung erkannt', () => {
  const alias = new Map([[normalizeAdvisorName('Ronny Eitner'), 'e1'], [normalizeAdvisorName('Eitner'), 'e1']]);
  const emps = new Map([['e1', { id: 'e1', isActive: true }], ['e2', { id: 'e2', isActive: false }]]);
  assertEquals(normalizeAdvisorName('Herr  Eitner '), 'eitner');
  assertEquals(resolveResponsible({ advisorName: 'Herr Eitner' }, alias, emps), { employeeId: 'e1', problem: null });
  assertEquals(resolveResponsible({ advisorName: 'X', reassignedTo: 'e1' }, alias, emps).problem, null);
  assertEquals(resolveResponsible({ reassignedTo: 'e2' }, alias, emps).problem, 'inactive');
  assertEquals(resolveResponsible({ advisorName: 'Unbekannt' }, alias, emps).problem, 'unmapped');
  assertEquals(resolveResponsible({ advisorName: '' }, alias, emps).problem, 'missing');
});
Deno.test('19 Eindeutige Versandkennung je Stufe', () => {
  assertEquals(new Set([1, 2, 3, 1].map((s) => reminderKey('o1', s))).size, 3);
});
Deno.test('Versandprüfung: offen, fällig, nicht versendet, zuständig, aktiv, freigegeben', () => {
  const base = { offer: open(30), stage: 1, alreadySent: [], recipientActive: true, stillResponsible: true, gate, now: NOW };
  assertEquals(reminderSendDecision(base), { send: true, previewOnly: false, reason: null });
  assertEquals(reminderSendDecision({ ...base, alreadySent: [1] }).reason, 'already_sent');
  assertEquals(reminderSendDecision({ ...base, stage: 2 }).reason, 'not_due');
  assertEquals(reminderSendDecision({ ...base, offer: open(30, { status: 'order' }) }).reason, 'offer_closed');
  assertEquals(reminderSendDecision({ ...base, stillResponsible: false }).reason, 'responsibility_changed');
  assertEquals(reminderSendDecision({ ...base, recipientActive: false }).reason, 'recipient_inactive');
});
Deno.test('26 Notstopp verhindert jeden Versand', () => {
  const d = reminderSendDecision({ offer: open(30), stage: 1, alreadySent: [], recipientActive: true, stillResponsible: true, gate: { ...gate, emergencyStop: true }, now: NOW });
  assertEquals(d, { send: false, previewOnly: false, reason: 'emergency_stop' });
});
Deno.test('27 Testmodus und fehlende Freigabe erzeugen nur Vorschau', () => {
  const b = { offer: open(30), stage: 1, alreadySent: [], recipientActive: true, stillResponsible: true, now: NOW };
  assertEquals(reminderSendDecision({ ...b, gate: { ...gate, testMode: true } }).previewOnly, true);
  assertEquals(reminderSendDecision({ ...b, gate: { ...gate, productionReleased: false } }).send, false);
});
Deno.test('Abschlussquoten: gesamt und nur entschiedene', () => {
  assertEquals(closingRates({ created: 10, accepted: 2, declined: 3 }), { overall: 20, decided: 40 });
  assertEquals(closingRates({ created: 0, accepted: 0, declined: 0 }), { overall: null, decided: null });
});
Deno.test('28 Bestandsanalyse zählt erwartete Erinnerungen und Berichte', () => {
  const a = inventoryAnalysis([
    { createdAt: hoursAgo(10), value: 1, currency: 'EUR', employeeId: 'a' },
    { createdAt: hoursAgo(30), value: 2, currency: 'EUR', employeeId: 'a' },
    { createdAt: hoursAgo(200), value: 3, currency: 'CHF', employeeId: 'b' },
    { createdAt: hoursAgo(90), value: 4, currency: 'EUR', employeeId: null },
  ], NOW);
  assertEquals([a.open, a.over24, a.over48, a.over72, a.over7d], [4, 3, 2, 2, 1]);
  assertEquals([a.expectedReminders, a.expectedReports, a.unassigned], [3, 2, 1]);
  assertEquals(a.totals, { EUR: 7, CHF: 3 });
});

import { escalationMail, reminderMail, unassignedMail } from './offer-control-mail.ts';

Deno.test('Mail-Betreffzeilen entsprechen der Vorgabe', () => {
  const base = { employeeName: 'Lars', offerNumber: 'ANG-1', customerName: 'Kunde <b>', customerPhone: '1', customerEmail: 'k@x.de',
    device: 'G', value: 1000, currency: 'EUR', createdAt: hoursAgo(25), ageHours: 25, lastContactAt: null, contactCount: 0 };
  assertEquals(reminderMail({ ...base, stage: 1 }).subject, 'ALIX WORK | 1. Angebotserinnerung | ANG-1 | Kunde <b>');
  assertEquals(reminderMail({ ...base, stage: 2 }).subject, 'ALIX WORK | 2. Angebotserinnerung | ANG-1 | 48 Stunden offen');
  assertEquals(reminderMail({ ...base, stage: 3 }).subject, 'ALIX WORK | DRINGEND | 3. Angebotserinnerung | ANG-1');
  const html = reminderMail({ ...base, stage: 1 }).html;
  assert(!html.includes('Kunde <b>') && html.includes('Kunde &lt;b&gt;'));
  assert(html.includes('Angebot jetzt bearbeiten') && html.includes('edit=ANG-1'));
});
Deno.test('Eskalationsmail: Betreff mit Anzahl und Gesamtwert, Links je Zeile', () => {
  const { summary, escalated } = employeeSummary([ro('A', 80, 1000), ro('B', 200, 500)], NOW);
  const m = escalationMail({ kind: 'escalation', employee: { id: 'e1', name: 'Lars', department: '', location: '', company: '' }, summary, rows: escalated, escalatedAt: NOW.toISOString() });
  assert(m.subject.startsWith('ALIX WORK | VERTRIEBSESKALATION | Lars | 2 Angebote | '));
  assert(m.subject.includes('1.500,00'));
  assert(m.html.includes('edit=A') && m.html.includes('edit=B'));
  assert(m.html.indexOf('edit=B') < m.html.indexOf('edit=A'));
  assert(unassignedMail([]).subject.includes('0 Angebote'));
});
