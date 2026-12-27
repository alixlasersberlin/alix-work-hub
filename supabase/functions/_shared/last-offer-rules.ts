// ALIX Last Offer Management – reine Regeln (Preis, Texte, Kanalprüfung, Export, Signaturen).
// Ohne Datenbank- oder Netzwerkzugriff, damit Browser, Serverdienst und Tests dieselbe Logik nutzen.
import { calcLineDiscount } from './line-discount.ts';

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export type Channel = 'email' | 'whatsapp' | 'sms';
export const CHANNELS: Channel[] = ['email', 'whatsapp', 'sms'];
export const CHANNEL_LABEL: Record<Channel, string> = { email: 'E-Mail', whatsapp: 'WhatsApp', sms: 'SMS' };

// ---------- Preisberechnung ----------
export type DiscountMode = 'pct' | 'eur' | 'final' | 'none';
export interface DiscountSpec {
  mode: DiscountMode;
  value?: number;
  /** nur bei mode = 'final': Endpreis netto oder brutto */
  basis?: 'net' | 'gross';
  /** individueller Zusatzrabatt je Position (Positions-ID → Prozent oder Euro netto) */
  lineOverrides?: Record<string, { mode: 'pct' | 'eur'; value: number }>;
}
export interface PriceSource {
  priceMode?: unknown;
  lines?: unknown;
  paymentDiscount?: unknown;
  currency?: unknown;
}
export interface PricedLine {
  id: string; name: string; quantity: number; taxRate: number;
  oldNet: number; newNet: number; extraNet: number;
}
export interface PriceResult {
  ok: true; currency: 'EUR' | 'CHF'; lines: PricedLine[];
  oldNet: number; oldTax: number; oldGross: number; existingDiscountGross: number;
  extraDiscountNet: number; extraDiscountPct: number;
  newNet: number; newTax: number; newGross: number; savingsGross: number;
}
export type PriceOutcome = PriceResult | { ok: false; error: string };

export function priceOffer(src: PriceSource, spec: DiscountSpec): PriceOutcome {
  const fail = (error: string): PriceOutcome => ({ ok: false, error });
  const currency = src.currency === 'CHF' ? 'CHF' : 'EUR';
  const gross = src.priceMode !== 'net';
  const raw = Array.isArray(src.lines) ? src.lines.filter((l) => l && typeof l === 'object') as any[] : [];
  if (!raw.length) return fail('Angebot enthält keine Positionen');
  if (!spec || !['pct', 'eur', 'final', 'none'].includes(spec.mode)) return fail('Ungültige Rabattart');
  const value = num(spec.value);
  const overrides = spec.lineOverrides && typeof spec.lineOverrides === 'object' ? spec.lineOverrides : {};

  let lineDiscountGross = 0;
  const base = raw.map((l, i) => {
    const tax = num(l.tax_percentage);
    const d = calcLineDiscount(l);
    const net = gross ? d.lineTotal / (1 + tax / 100) : d.lineTotal;
    lineDiscountGross += gross ? d.discountTotal : d.discountTotal * (1 + tax / 100);
    return { id: String(l.id ?? i), name: String(l.name ?? `Position ${i + 1}`), quantity: d.quantity, tax, net };
  });
  if (base.some((l) => l.tax < 0 || l.tax > 30)) return fail('Unplausibler Steuersatz im Originalangebot – bitte Angebot prüfen');
  if (base.some((l) => l.net < 0)) return fail('Negativer Positionspreis im Originalangebot');
  const grossSum = base.reduce((s, l) => s + l.net * (1 + l.tax / 100), 0);
  if (!(grossSum > 0)) return fail('Angebot hat keinen Preis');
  const payDiscount = Math.min(Math.max(0, num(src.paymentDiscount)), grossSum);
  const f = 1 - payDiscount / grossSum;
  const cur = base.map((l) => ({ ...l, cNet: l.net * f }));
  const curNet = cur.reduce((s, l) => s + l.cNet, 0);
  const curGross = cur.reduce((s, l) => s + l.cNet * (1 + l.tax / 100), 0);
  if (!(curNet > 0)) return fail('Angebot hat nach bestehenden Rabatten keinen Preis');

  let k = 1; // einheitlicher Faktor für Positionen ohne individuelle Vorgabe
  if (spec.mode === 'pct') {
    if (!(value > 0) || value >= 100) return fail('Prozentrabatt muss größer 0 und kleiner 100 sein');
    k = 1 - value / 100;
  } else if (spec.mode === 'eur') {
    if (!(value > 0) || r2(value) >= r2(curNet)) return fail('Rabattbetrag muss größer 0 und kleiner als der bisherige Nettopreis sein');
    k = 1 - value / curNet;
  } else if (spec.mode === 'final') {
    const ref = spec.basis === 'gross' ? curGross : curNet;
    if (!(value > 0) || r2(value) >= r2(ref)) return fail('Endpreis muss größer 0 und kleiner als der bisherige Preis sein');
    k = value / ref;
  }
  const known = new Set(cur.map((l) => l.id));
  for (const id of Object.keys(overrides)) if (!known.has(id)) return fail('Unbekannte Position im Rabatt');
  if (spec.mode === 'final' && Object.keys(overrides).length) return fail('Manueller Endpreis und Positionsrabatte lassen sich nicht kombinieren');

  const lines: PricedLine[] = [];
  for (const l of cur) {
    const o = overrides[l.id];
    let newNet = l.cNet * k;
    if (o) {
      const v = num(o.value);
      if (o.mode === 'pct') {
        if (v < 0 || v >= 100) return fail(`Positionsrabatt für „${l.name}“ muss zwischen 0 und unter 100 % liegen`);
        newNet = l.cNet * (1 - v / 100);
      } else if (o.mode === 'eur') {
        if (v < 0 || v > l.cNet + 0.004) return fail(`Positionsrabatt für „${l.name}“ ist höher als der bisherige Nettopreis`);
        newNet = l.cNet - v;
      } else return fail('Ungültige Rabattart je Position');
    }
    if (newNet < -0.004) return fail('Negativer Preis ist nicht zulässig');
    newNet = Math.max(0, newNet);
    lines.push({ id: l.id, name: l.name, quantity: l.quantity, taxRate: l.tax, oldNet: r2(l.cNet), newNet: r2(newNet), extraNet: r2(l.cNet - newNet) });
  }
  // Summen aus ungerundeten Positionswerten, damit keine Cent-Abweichungen durch Positionsrundung entstehen.
  let sumNew = 0, sumTax = 0;
  cur.forEach((l) => {
    const o = overrides[l.id];
    const n = Math.max(0, o ? (o.mode === 'pct' ? l.cNet * (1 - num(o.value) / 100) : l.cNet - num(o.value)) : l.cNet * k);
    sumNew += n; sumTax += n * l.tax / 100;
  });
  const oldGross = r2(curGross), oldNet = r2(curNet), oldTax = r2(oldGross - oldNet);
  let newNet = r2(sumNew), newTax = r2(sumTax), newGross = r2(newNet + newTax);
  if (spec.mode === 'final') {
    if (spec.basis === 'gross') { newGross = r2(value); newTax = r2(newGross - newNet); }
    else { newNet = r2(value); newGross = r2(newNet + newTax); }
  }
  const extraDiscountNet = r2(oldNet - newNet);
  if (!(extraDiscountNet > 0)) return fail('Es wurde kein Zusatzrabatt gewählt');
  if (!(newNet > 0) || newTax < 0) return fail('Der neue Preis muss größer als 0 sein');
  const savingsGross = r2(oldGross - newGross);
  if (!(savingsGross > 0)) return fail('Keine Ersparnis gegenüber dem bisherigen Preis');
  return {
    ok: true, currency, lines, oldNet, oldTax, oldGross,
    existingDiscountGross: r2(payDiscount + lineDiscountGross),
    extraDiscountNet, extraDiscountPct: r2((extraDiscountNet / oldNet) * 100),
    newNet, newTax, newGross, savingsGross,
  };
}

export function fmtMoney(n: unknown, currency: string = 'EUR'): string {
  const v = num(n);
  const s = Math.abs(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${v < 0 ? '-' : ''}${s} ${currency === 'CHF' ? 'CHF' : '€'}`;
}
export function fmtDate(iso: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

// ---------- Angebotsauswahl ----------
export const CLOSED_OUTCOMES = ['gewonnen', 'verloren', 'abgelehnt', 'storniert'];
export interface OfferRowLike {
  status?: unknown; accepted_at?: unknown; declined_at?: unknown; signed_at?: unknown; signature_signed_at?: unknown; tenant_code?: unknown;
}
/** Offen = Entwurf ohne Annahme, Ablehnung, Unterschrift, Storno oder Auftrag. */
export function isOpenOffer(row: OfferRowLike, outcome?: unknown): boolean {
  if (row.status !== 'draft') return false;
  if (row.accepted_at || row.declined_at || row.signed_at || row.signature_signed_at) return false;
  if (typeof outcome === 'string' && CLOSED_OUTCOMES.includes(outcome.toLowerCase())) return false;
  return true;
}
export function ageDays(offerDate: unknown, today: Date = new Date()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(offerDate ?? ''));
  if (!m) return 0;
  const a = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const b = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((b - a) / 86400000));
}
export function addDaysIso(today: Date, days: number): string {
  const d = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + days));
  return d.toISOString().slice(0, 10);
}

/** Heutiges Kalenderdatum in Berlin (JJJJ-MM-TT). */
export function berlinToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now);
}
export function isoPlusDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ---------- Status und Farben ----------
export type DisplayStatus = 'open' | 'prepared' | 'sent' | 'opened' | 'followup' | 'replied' | 'accepted' | 'failed' | 'expired' | 'declined' | 'withdrawn';
export const STATUS_META: Record<DisplayStatus, { label: string; color: string }> = {
  open: { label: 'Offen', color: '#9ca3af' },
  prepared: { label: 'Vorbereitet', color: '#3b82f6' },
  sent: { label: 'Gesendet', color: '#eab308' },
  opened: { label: 'Geöffnet / gelesen', color: '#8b5cf6' },
  followup: { label: 'Wiedervorlage', color: '#f97316' },
  replied: { label: 'Antwort', color: '#22c55e' },
  accepted: { label: 'Angenommen', color: '#15803d' },
  failed: { label: 'Fehler', color: '#ef4444' },
  expired: { label: 'Abgelaufen', color: '#4b5563' },
  declined: { label: 'Abgelehnt', color: '#4b5563' },
  withdrawn: { label: 'Zurückgezogen', color: '#4b5563' },
};
export type MessageStatus = 'reserved' | 'accepted' | 'delivered' | 'opened' | 'read' | 'failed' | 'unknown' | 'blocked';
export const MESSAGE_META: Record<MessageStatus, { label: string; color: string }> = {
  reserved: { label: 'Vorbereitet', color: '#3b82f6' },
  accepted: { label: 'Vom Anbieter angenommen', color: '#eab308' },
  delivered: { label: 'Zugestellt', color: '#eab308' },
  opened: { label: 'Öffnung registriert', color: '#8b5cf6' },
  read: { label: 'Gelesen', color: '#8b5cf6' },
  failed: { label: 'Fehler', color: '#ef4444' },
  unknown: { label: 'Unklar – nicht erneut senden', color: '#ef4444' },
  blocked: { label: 'Gesperrt', color: '#9ca3af' },
};

// ---------- Texte ----------
export const PLACEHOLDERS = ['kunde', 'produkt', 'alter_preis', 'rabatt', 'neuer_preis', 'ersparnis', 'gueltig_bis', 'link', 'nummer', 'original'] as const;
export type TemplateVars = Record<(typeof PLACEHOLDERS)[number], string>;
export const DEFAULT_TEMPLATES: Record<Channel, { subject?: string; body: string }> = {
  email: {
    subject: 'Ihr letztes Sonderangebot {{nummer}} – exklusiver Sonderpreis bis {{gueltig_bis}}',
    body: 'Guten Tag {{kunde}},\n\nzu Ihrem Angebot {{original}} ({{produkt}}) erhalten Sie heute unser letztes Sonderangebot:\n\nBisheriger Preis: {{alter_preis}}\nZusatzrabatt: {{rabatt}}\nNeuer Sonderpreis: {{neuer_preis}}\nIhre Ersparnis: {{ersparnis}}\n\nDer Sonderpreis gilt bis einschließlich {{gueltig_bis}}. Alle übrigen Bedingungen Ihres Angebots bleiben unverändert.\n\nIhr Sonderangebot können Sie hier ansehen: {{link}}\n\nMit freundlichen Grüßen\nAlix Lasers',
  },
  whatsapp: {
    body: 'Guten Tag {{kunde}}, zu Ihrem Angebot {{original}} ({{produkt}}) gibt es unser letztes Sonderangebot: {{neuer_preis}} statt {{alter_preis}} – Sie sparen {{ersparnis}}. Gültig bis {{gueltig_bis}}. Details: {{link}}',
  },
  sms: {
    body: 'Alix Lasers: Ihr letztes Sonderangebot {{nummer}}: {{neuer_preis}} statt {{alter_preis}}, gültig bis {{gueltig_bis}}. Details: {{link}}',
  },
};
export const TEXT_LIMIT: Record<Channel, number> = { email: 8000, whatsapp: 1000, sms: 480 };

export function renderTemplate(tpl: unknown, vars: TemplateVars): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof tpl !== 'string' || !tpl.trim()) return { ok: false, error: 'Text fehlt' };
  const unknown = new Set<string>();
  const text = tpl.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (_m, key: string) => {
    const k = key.toLowerCase();
    if (!(PLACEHOLDERS as readonly string[]).includes(k)) { unknown.add(key); return ''; }
    return (vars as Record<string, string>)[k] ?? '';
  });
  if (unknown.size) return { ok: false, error: `Unbekannte Platzhalter: ${[...unknown].join(', ')}` };
  if (/\{\{|\}\}/.test(text)) return { ok: false, error: 'Unvollständiger Platzhalter im Text' };
  return { ok: true, text: text.trim() };
}

// ---------- Kanalprüfung ----------
export interface GateInput {
  channel: Channel; isTest: boolean; liveEnabled: boolean; recipient: string | null;
  hasPermission: boolean; optedOut: boolean; providerConfigured: boolean;
  waTemplateApproved?: boolean; waServiceWindow?: boolean; withPdf?: boolean; hasPdf?: boolean;
}
export function channelGate(g: GateInput): { ok: true; via?: 'template' | 'window' } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  if (!g.recipient) return no(g.channel === 'email' ? 'Keine E-Mail-Adresse beim Kunden hinterlegt' : 'Keine gültige Mobilnummer beim Kunden hinterlegt');
  if (g.optedOut) return no('Widerspruch / Sperrliste: Kunde darf auf diesem Kanal nicht angeschrieben werden');
  if (!g.hasPermission) return no('Nachweis der zulässigen Ansprache für diesen Kanal fehlt');
  if (g.withPdf && !g.hasPdf) return no('PDF des Sonderangebots liegt noch nicht vor');
  if (g.isTest) return { ok: true };
  if (!g.liveEnabled) return no('Produktivversand ist noch nicht freigegeben');
  if (!g.providerConfigured) return no('Versandanbieter für diesen Kanal ist nicht eingerichtet');
  if (g.channel === 'whatsapp') {
    if (g.waTemplateApproved) return { ok: true, via: 'template' };
    if (g.waServiceWindow) return { ok: true, via: 'window' };
    return no('Keine genehmigte WhatsApp-Vorlage und kein offenes 24-Stunden-Servicefenster');
  }
  return { ok: true };
}

export function normEmail(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  return s.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s) ? s : null;
}
export function normPhone(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40 || !/^[+\d\s()./-]+$/.test(raw)) return null;
  let p = raw.trim().replace(/[\s()./-]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  else if (p.startsWith('0')) p = '+49' + p.slice(1);
  else if (!p.startsWith('+')) p = '+' + p;
  return /^\+[1-9]\d{6,14}$/.test(p) ? p : null;
}
export function contactFor(channel: Channel, email: unknown, phone: unknown): string | null {
  return channel === 'email' ? normEmail(email) : normPhone(phone);
}

/** Testmodus: Ergebnis hängt nur vom künstlichen Empfänger ab; es wird nie ein Anbieter aufgerufen. */
export function testProviderOutcome(recipient: string): 'accepted' | 'failed' | 'unknown' {
  if (/fail|\+49155000099/.test(recipient)) return 'failed';
  if (/unknown|\+49155000098/.test(recipient)) return 'unknown';
  return 'accepted';
}

// ---------- Export ----------
/** Schutz vor Formel-Injektion in Excel: riskante Anfangszeichen werden entschärft. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
export function toCsv(headers: string[], rows: unknown[][]): string {
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
}
export const deNumber = (n: unknown) => num(n).toFixed(2).replace('.', ',');

// ---------- Signaturen ----------
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function hmac(hash: 'SHA-256' | 'SHA-1', secret: string, msg: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, enc.encode(msg));
}
/** Kundenlink: <id>.<mac>; die Prüfsumme hängt an Geheimnis, Vorgang und widerrufbarer Zufallszahl. */
export async function linkToken(secret: string, id: string, nonce: string): Promise<string> {
  if (secret.length < 32) throw new Error('Linksignatur nicht verfügbar');
  return `${id}.${hex(await hmac('SHA-256', secret, `last-offer-link:v1:${id}:${nonce}`)).slice(0, 48)}`;
}
export function parseLinkToken(token: unknown): { id: string; mac: string } | null {
  const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{48})$/.exec(String(token ?? ''));
  return m ? { id: m[1], mac: m[2] } : null;
}
export async function validLinkToken(secret: string, token: unknown, nonce: string): Promise<boolean> {
  const p = parseLinkToken(token);
  if (!p) return false;
  return safeEqual(await linkToken(secret, p.id, nonce), `${p.id}.${p.mac}`);
}
/** Twilio-Signatur: Base64(HMAC-SHA1(URL + sortierte Parameter)). */
export async function twilioSignature(authToken: string, url: string, params: Record<string, string>): Promise<string> {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const bytes = new Uint8Array(await hmac('SHA-1', authToken, data));
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}
export async function validTwilioSignature(authToken: string, url: string, params: Record<string, string>, given: unknown): Promise<boolean> {
  if (!authToken || typeof given !== 'string' || !given) return false;
  return safeEqual(await twilioSignature(authToken, url, params), given);
}
export function twilioKind(status: unknown): 'accepted' | 'delivered' | 'read' | 'failed' | null {
  switch (String(status ?? '').toLowerCase()) {
    case 'sent': return 'accepted';
    case 'delivered': return 'delivered';
    case 'read': return 'read';
    case 'failed': case 'undelivered': return 'failed';
    default: return null;
  }
}
export function resendKind(type: unknown): 'delivered' | 'opened' | 'clicked' | 'failed' | 'delayed' | null {
  switch (String(type ?? '')) {
    case 'email.delivered': return 'delivered';
    case 'email.opened': return 'opened';
    case 'email.clicked': return 'clicked';
    case 'email.bounced': case 'email.complained': return 'failed';
    case 'email.delivery_delayed': return 'delayed';
    default: return null;
  }
}
