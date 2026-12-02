// ALIX OFFER CONTROL – E-Mail-Vorlagen (Abschnitte 5–9). Rein und testbar; alle Fremdtexte werden escaped.
import { escapeHtml as e } from './security-core.ts';
import { formatTotals, URGENCY_LABEL, type EmployeeSummary, type ReportRow, type Urgency } from './offer-control-rules.ts';

export const APP_URL = 'https://app.alixwork.de';
export const MAIL_LOGO_URL = 'https://alixwork.de/__l5e/assets-v1/62ec35b5-5b0b-42a6-b4cd-28fa1a1135db/alix-logo-gold-pdf.png';
export const offerUrl = (offerNumber: string) => `${APP_URL}/verkauf/angebot/neu?edit=${encodeURIComponent(offerNumber)}`;
export const monitorUrl = (params: Record<string, string> = {}) => {
  const q = new URLSearchParams(params).toString();
  return `${APP_URL}/verkauf/angebotsueberwachung${q ? `?${q}` : ''}`;
};

const GOLD = '#C9A24B';
const URGENCY_COLOR: Record<Urgency, string> = {
  gruen: '#1f7a3a', gelb: '#b38f00', orange: '#d9731a', rot: '#c0392b', dunkelrot: '#7b1010',
};

const de = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '–';
export const money = (v: number, c = 'EUR') => new Intl.NumberFormat('de-DE', { style: 'currency', currency: c || 'EUR' }).format(Number(v) || 0);
const hours = (h: number) => `${Math.floor(h)} Std.`;

function layout(title: string, body: string): string {
  return `<!doctype html><html lang="de"><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 0"><tr><td align="center">
<table role="presentation" width="680" cellpadding="0" cellspacing="0" style="max-width:680px;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#0b0b0b;padding:20px 28px;border-bottom:3px solid ${GOLD}">
<img src="${MAIL_LOGO_URL}" alt="ALIX LASERS" height="40" style="display:block;height:40px"></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 18px;font-size:20px;color:#0b0b0b">${e(title)}</h1>
${body}
<p style="margin:28px 0 0;font-size:12px;color:#777">Diese Nachricht wurde automatisch durch ALIX OFFER CONTROL erstellt.</p>
</td></tr></table></td></tr></table></body></html>`;
}

const button = (label: string, href: string) =>
  `<p style="margin:22px 0"><a href="${e(href)}" style="display:inline-block;background:${GOLD};color:#0b0b0b;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px">${e(label)}</a></p>`;
const list = (items: [string, string][]) =>
  `<ul style="padding-left:18px;margin:8px 0;line-height:1.6">${items.map(([k, v]) => `<li><strong>${e(k)}:</strong> ${e(v)}</li>`).join('')}</ul>`;
const p = (t: string) => `<p style="margin:0 0 12px;line-height:1.55">${t}</p>`;

export type ReminderData = {
  stage: 1 | 2 | 3;
  employeeName: string;
  offerNumber: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  device: string;
  value: number;
  currency: string;
  createdAt: string;
  ageHours: number;
  lastContactAt: string | null;
  contactCount: number;
};

export function reminderMail(d: ReminderData): { subject: string; html: string; text: string } {
  const subject = d.stage === 1
    ? `ALIX WORK | 1. Angebotserinnerung | ${d.offerNumber} | ${d.customerName}`
    : d.stage === 2
      ? `ALIX WORK | 2. Angebotserinnerung | ${d.offerNumber} | 48 Stunden offen`
      : `ALIX WORK | DRINGEND | 3. Angebotserinnerung | ${d.offerNumber}`;
  const hello = p(`Hallo ${e(d.employeeName || 'Kollegin/Kollege')},`);
  const off = `<strong>${e(d.offerNumber)}</strong>`, cust = `<strong>${e(d.customerName)}</strong>`;
  let intro: string, facts: [string, string][];
  if (d.stage === 1) {
    intro = p(`das von Ihnen betreute Angebot ${off} für den Kunden ${cust} ist seit 24 Stunden offen.`)
      + p('Bitte nehmen Sie Kontakt mit dem Kunden auf, klären Sie mögliche Rückfragen und dokumentieren Sie das Ergebnis Ihrer Kontaktaufnahme in ALIX WORK.');
    facts = [['Kunde', d.customerName], ['Telefonnummer', d.customerPhone || '–'], ['E-Mail', d.customerEmail || '–'], ['Gerät', d.device || '–'],
      ['Angebotswert', money(d.value, d.currency)], ['Erstellt am', de(d.createdAt)], ['Angebotsalter', hours(d.ageHours)]];
  } else if (d.stage === 2) {
    intro = p(`das Angebot ${off} für den Kunden ${cust} ist seit 48 Stunden offen und wurde bisher nicht abgeschlossen.`)
      + p('Bitte nehmen Sie erneut Kontakt mit dem Kunden auf und dokumentieren Sie den aktuellen Bearbeitungsstand.');
    facts = [['Kunde', d.customerName], ['Telefonnummer', d.customerPhone || '–'], ['Gerät', d.device || '–'], ['Angebotswert', money(d.value, d.currency)],
      ['Letzte Kontaktaufnahme', d.lastContactAt ? de(d.lastContactAt) : 'keine dokumentiert'], ['Bisherige Kontaktversuche', String(d.contactCount)]];
  } else {
    intro = p(`das Angebot ${off} für den Kunden ${cust} ist seit mindestens 72 Stunden offen.`)
      + p('Die dritte Erinnerungsstufe wurde erreicht.')
      + p('Das Angebot wird nun automatisch in die Vertriebseskalation aufgenommen und dem Superadmin gemeldet.')
      + p('Bitte bearbeiten Sie das Angebot unverzüglich und dokumentieren Sie den aktuellen Kundenkontakt.');
    facts = [['Kunde', d.customerName], ['Telefonnummer', d.customerPhone || '–'], ['Gerät', d.device || '–'], ['Angebotswert', money(d.value, d.currency)],
      ['Angebotsalter', hours(d.ageHours)], ['Letzte Kontaktaufnahme', d.lastContactAt ? de(d.lastContactAt) : 'keine dokumentiert']];
  }
  const warn = d.stage === 2 ? p('Sollte das Angebot nach 72 Stunden weiterhin offen sein, wird es automatisch an den Superadmin eskaliert.') : '';
  const html = layout(d.stage === 3 ? 'Dringende Angebotserinnerung' : `${d.stage}. Angebotserinnerung`,
    hello + intro + `<p style="margin:16px 0 4px"><strong>Angebotsinformationen:</strong></p>` + list(facts) + warn + button('Angebot jetzt bearbeiten', offerUrl(d.offerNumber)));
  const text = `${subject}\n\n${facts.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nAngebot öffnen: ${offerUrl(d.offerNumber)}`;
  return { subject, html, text };
}

export type EmployeeInfo = { id: string; name: string; department: string; location: string; company: string };

export function escalationMail(input: {
  kind: 'escalation' | 'daily_report'; employee: EmployeeInfo; summary: EmployeeSummary; rows: ReportRow[]; escalatedAt: string;
}): { subject: string; html: string; text: string } {
  const { employee: emp, summary: s, rows } = input;
  const total = formatTotals(s.escalatedTotals);
  const subject = `ALIX WORK | VERTRIEBSESKALATION${input.kind === 'daily_report' ? ' | Tagesbericht' : ''} | ${emp.name} | ${rows.length} Angebote | ${total}`;
  const tr = rows.map((r) => `<tr>
<td style="padding:8px;border-bottom:1px solid #eee;border-left:6px solid ${URGENCY_COLOR[r.urgency]}"><a href="${e(offerUrl(r.offerNumber))}" style="color:#0b0b0b;font-weight:bold">${e(r.offerNumber)}</a></td>
<td style="padding:8px;border-bottom:1px solid #eee">${e(r.customerName)}</td>
<td style="padding:8px;border-bottom:1px solid #eee">${e(r.device || '–')}</td>
<td style="padding:8px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${e(money(r.value, r.currency))}</td>
<td style="padding:8px;border-bottom:1px solid #eee;white-space:nowrap">${e(hours(r.ageHours))}</td>
<td style="padding:8px;border-bottom:1px solid #eee;white-space:nowrap">${e(r.lastContactAt ? de(r.lastContactAt) : 'kein Kontakt')}</td>
<td style="padding:8px;border-bottom:1px solid #eee;color:${URGENCY_COLOR[r.urgency]};font-weight:bold">${e(r.label)}</td></tr>`).join('');
  const th = (t: string) => `<th align="left" style="padding:8px;background:#0b0b0b;color:${GOLD};font-size:12px">${e(t)}</th>`;
  const legend = (Object.keys(URGENCY_LABEL) as Urgency[]).map((u) =>
    `<span style="display:inline-block;margin:2px 10px 2px 0;font-size:12px"><span style="display:inline-block;width:10px;height:10px;background:${URGENCY_COLOR[u]};margin-right:4px"></span>${e(URGENCY_LABEL[u])}</span>`).join('');
  const body =
    `<p style="margin:0 0 6px"><strong>Mitarbeiterinformationen</strong></p>` +
    list([['Mitarbeitername', emp.name], ['Abteilung', emp.department || '–'], ['Standort', emp.location || '–'], ['Gesellschaft', emp.company || '–'],
      ['Mitarbeiter-ID', emp.id], ['Zeitpunkt der Eskalation', de(input.escalatedAt)]]) +
    `<p style="margin:14px 0 6px"><strong>Zusammenfassung</strong></p>` +
    list([['Offene Angebote des Mitarbeiters', String(s.openCount)], ['Gesamtwert aller offenen Angebote', formatTotals(s.openTotals)],
      ['Angebote älter als 72 Stunden', String(s.escalatedCount)], ['Gesamtwert der eskalierten Angebote', total],
      ['Ohne dokumentierten Kundenkontakt', String(s.withoutContact)], ['Mit dokumentiertem Kundenkontakt', String(s.withContact)],
      ['Ältestes offenes Angebot', s.oldest ? `${s.oldest.offerNumber} (${hours(s.oldest.ageHours)})` : '–'],
      ['Durchschnittliches Angebotsalter', `${Math.round(s.averageAgeHours)} Std.`]]) +
    `<div style="margin:10px 0">${legend}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px">
<tr>${['Angebotsnummer', 'Kunde', 'Gerät', 'Angebotswert', 'Angebotsalter', 'Letzter Kontakt', 'Status'].map(th).join('')}</tr>${tr}</table>` +
    `<p style="margin:16px 0 0;font-size:15px"><strong>Gesamtwert der eskalierten Angebote: ${e(total)}</strong></p>` +
    button('Alle eskalierten Angebote des Mitarbeiters öffnen', monitorUrl({ tab: 'eskaliert', employee: emp.id })) +
    button('Mitarbeiter-Vertriebsübersicht öffnen', monitorUrl({ tab: 'mitarbeiter', employee: emp.id }));
  const text = `${subject}\n\n${rows.map((r) => `${r.offerNumber} | ${r.customerName} | ${money(r.value, r.currency)} | ${hours(r.ageHours)} | ${r.label}`).join('\n')}`;
  return { subject, html: layout('ALIX OFFER CONTROL – Vertriebseskalation', body), text };
}

export function unassignedMail(rows: { offerNumber: string; customerName: string; advisorName: string | null; problem: string; ageHours: number; value: number; currency: string }[]) {
  const label: Record<string, string> = { missing: 'Kein Verkaufsberater eingetragen', unmapped: 'Beratername keinem Mitarbeiter zugeordnet', inactive: 'Mitarbeiter deaktiviert' };
  const subject = `ALIX WORK | OFFER CONTROL | ${rows.length} Angebote ohne verantwortlichen Mitarbeiter`;
  const items = rows.map((r) => `<li><a href="${e(offerUrl(r.offerNumber))}">${e(r.offerNumber)}</a> – ${e(r.customerName)} – ${e(money(r.value, r.currency))} – ${e(hours(r.ageHours))} – ${e(r.advisorName || '–')}: <strong>${e(label[r.problem] ?? r.problem)}</strong></li>`).join('');
  const html = layout('Angebote ohne verantwortlichen Mitarbeiter',
    p('Für folgende offene Angebote kann ALIX OFFER CONTROL keinen aktiven verantwortlichen Mitarbeiter ermitteln. Bitte ordnen Sie den Beraternamen zu oder weisen Sie das Angebot neu zu.') +
    `<ul style="line-height:1.6">${items}</ul>` + button('Zuordnung öffnen', monitorUrl({ tab: 'einstellungen' })));
  return { subject, html, text: `${subject}\n${rows.map((r) => r.offerNumber).join(', ')}` };
}
