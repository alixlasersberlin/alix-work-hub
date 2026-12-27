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
  /** Freigabe genau dieses Kanals; fehlt sie, bleibt der Kanal im Produktivbereich gesperrt. */
  channelLive?: boolean; tenantBlock?: string | null; smsPrefixes?: string[];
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
  if (g.tenantBlock) return no(g.tenantBlock);
  if (!g.liveEnabled || g.channelLive !== true) return no('Produktivversand ist für diesen Kanal noch nicht freigegeben');
  if (g.channel === 'sms' && !(g.smsPrefixes ?? []).some((p) => g.recipient!.startsWith(p))) return no('Zielland ist für SMS beim Anbieter nicht freigeschaltet');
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
/** Öffnungssignal je einzelner Sonderangebots-Mail: signierte Kennung der Nachricht, ohne Empfängerdaten. */
export async function pixelToken(secret: string, messageId: string): Promise<string> {
  if (secret.length < 32) throw new Error('Signatur nicht verfügbar');
  return `${messageId}.${hex(await hmac('SHA-256', secret, `last-offer-open:v1:${messageId}`)).slice(0, 48)}`;
}
/** Liefert die Kennung der Nachricht, wenn die Signatur stimmt, sonst null. */
export async function pixelMessageId(secret: string, token: unknown): Promise<string | null> {
  const p = parseLinkToken(token);
  if (!p) return null;
  try { return safeEqual(await pixelToken(secret, p.id), `${p.id}.${p.mac}`) ? p.id : null; } catch { return null; }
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

// ---------- Absenderkennung je Mandant ----------
/** Nur Mandanten mit hinterlegter Absenderkennung dürfen versenden; alle anderen bleiben gesperrt. */
export const TENANT_SENDERS: Record<string, { emailFrom: string; replyTo: string }> = {
  DE: { emailFrom: 'Alix Lasers ® <vertrieb@alixwork.de>', replyTo: 'rde@alix-lasers.com' },
  TEST: { emailFrom: 'Test <test@example.invalid>', replyTo: 'test@example.invalid' },
};
export const AT_BLOCK_REASON = 'Mandant Alix Austria ist gesperrt. Voraussetzung für ein Sonderangebot: getrennte deutsche Kundenanlage, bestätigte Steuerregel für den deutschen Neuvorgang und ausdrückliche Bestätigung je Fall';
export function tenantBlock(code: unknown): string | null {
  if (code === 'AT') return AT_BLOCK_REASON;
  if (typeof code !== 'string' || !TENANT_SENDERS[code]) return 'Für diesen Mandanten ist keine Absenderkennung hinterlegt';
  return null;
}

// ---------- Alix Austria: gesonderter Übernahmefall (nur Entwurf und Nachweise, keine Freigabe) ----------
export const AT_CONFIRM_PHRASE = 'FALL BESTÄTIGEN';
export const AT_SOURCE = 'zoho_eu_2';
export interface AtTakeoverLike {
  de_customer_id?: unknown; authorized_entity?: unknown; authorization_evidence?: unknown;
  tax_rule?: unknown; tax_rate?: unknown; tax_confirmed_by?: unknown; tax_evidence?: unknown; case_evidence?: unknown;
}
const filled = (v: unknown, min = 3) => typeof v === 'string' && v.trim().length >= min;
/** Offene Voraussetzungen eines Übernahmefalls. Nichts wird vorbelegt oder angenommen – jede Angabe braucht einen eigenen Nachweis. */
export function atTakeoverMissing(c: AtTakeoverLike): string[] {
  const out: string[] = [];
  if (!filled(c.de_customer_id, 10)) out.push('Getrennte deutsche Kundenanlage ist nicht zugeordnet');
  if (!filled(c.authorized_entity)) out.push('Übernehmende deutsche Gesellschaft ist nicht benannt');
  if (!filled(c.authorization_evidence, 5)) out.push('Nachweis der rechtlichen Berechtigung der Gesellschaft fehlt');
  if (!filled(c.tax_rule, 5)) out.push('Bestätigte Steuerregel für den deutschen Neuvorgang fehlt');
  if (typeof c.tax_rate !== 'number' || !Number.isFinite(c.tax_rate) || c.tax_rate < 0 || c.tax_rate > 100) out.push('Bestätigter Steuersatz fehlt (wird nie vorbelegt)');
  if (!filled(c.tax_confirmed_by)) out.push('Wer die Steuerregel bestätigt hat, ist nicht angegeben');
  if (!filled(c.tax_evidence, 5)) out.push('Nachweis der Steuerbestätigung fehlt');
  if (!filled(c.case_evidence, 5)) out.push('Nachweis der Bestätigung für diesen einzelnen Fall fehlt');
  return out;
}
/** Eine deutsche Kundenanlage darf weder der Austria-Kunde selbst noch ein Austria-Datensatz sein. */
export function atGermanCustomerProblem(c: { id?: unknown; source_system?: unknown } | null | undefined, atCustomerId: unknown): string | null {
  if (!c || typeof c.id !== 'string') return 'Deutsche Kundenanlage nicht gefunden oder nicht zugänglich';
  if (c.id === atCustomerId) return 'Die deutsche Kundenanlage muss ein eigener Datensatz sein, nicht der Austria-Kunde';
  if (c.source_system === AT_SOURCE) return 'Der gewählte Kunde gehört zu Alix Austria – bitte eine getrennte deutsche Kundenanlage wählen';
  return null;
}

// ---------- Antworten ----------
const STOP_WORDS = ['STOP', 'STOPP', 'STOPALL', 'STOP ALL', 'UNSUBSCRIBE', 'ABMELDEN', 'ABBESTELLEN', 'CANCEL', 'END', 'QUIT', 'KEINE WERBUNG'];
/** Muss zur SQL-Funktion lo_inbound_record passen: nur die alleinstehende Abmeldung zählt. */
export function isStopWord(text: unknown): boolean {
  return STOP_WORDS.includes(String(text ?? '').replace(/[\s.!]+$/, '').trim().toUpperCase());
}
export function extractLoRef(text: unknown): string | null {
  const m = /\bLSO-\d{4}-\d{5}\b/i.exec(String(text ?? ''));
  return m ? m[0].toUpperCase() : null;
}
/** Twilio-Adresse ("whatsapp:+49…") → E.164; alles andere wird verworfen. */
export function twilioAddress(raw: unknown): string | null {
  const s = String(raw ?? '').replace(/^whatsapp:/i, '').trim();
  return /^\+[1-9]\d{6,14}$/.test(s) ? s : null;
}
/** Nachrichtenkennungen aus In-Reply-To/References (ohne spitze Klammern). */
export function mailRefIds(...headers: unknown[]): string[] {
  const out = new Set<string>();
  for (const h of headers) for (const m of String(h ?? '').matchAll(/<([^<>\s]{3,200})>/g)) { out.add(m[1]); out.add(m[1].split('@')[0]); }
  return [...out].slice(0, 40);
}

// ---------- Kanalbereitschaft (fail-closed: unbekannt = nicht erfüllt) ----------
export interface ReadinessFacts {
  email: { keys: boolean; domain: string; domainVerified: boolean | null; webhookEnabled: boolean | null; webhookRejectsUnsigned: boolean | null; webhookSecretOk?: boolean | null; openTracking: boolean | null; receiving: boolean | null; replyMailbox?: { address: string | null; connected: boolean; lastRun: string | null } | null };
  sms: { configured: boolean; accountActive: boolean | null; sender: string | null; inboundUrlOk: boolean | null; callbackAuth: boolean | null; prefixes: string[]; replyNumbers?: number | null };
  whatsapp: { sender: string | null; senderOnline: boolean | null; inboundUrlOk: boolean | null; template: { sid: string; name: string; status: string; category: string } | null; callbackAuth: boolean | null; marketingConsents: number | null; separateAccount?: boolean };
  testRecipients: Partial<Record<Channel, string>>;
  proofs: Partial<Record<Channel, { at: string; status: string }>>;
  now: string;
}
export interface ReadinessCheck { key: string; label: string; ok: boolean; blocking: boolean; detail: string }
export interface ChannelReadiness { ready: boolean; checks: ReadinessCheck[]; blockers: string[] }
export const PROOF_MAX_AGE_DAYS = 30;
export const REPLY_SYNC_MAX_AGE_MIN = 60;

export function buildReadiness(f: ReadinessFacts): Record<Channel, ChannelReadiness> {
  const mk = (list: ReadinessCheck[]): ChannelReadiness => {
    const blockers = list.filter((c) => c.blocking && !c.ok).map((c) => `${c.label}: ${c.detail}`);
    return { ready: blockers.length === 0, checks: list, blockers };
  };
  const c = (key: string, label: string, ok: boolean | null, good: string, bad: string, blocking = true): ReadinessCheck =>
    ({ key, label, ok: ok === true, blocking, detail: ok === true ? good : ok === null ? `nicht prüfbar – ${bad}` : bad });
  const proof = (ch: Channel): ReadinessCheck[] => {
    const rec = f.testRecipients[ch];
    const p = f.proofs[ch];
    const fresh = Boolean(p && ['delivered', 'read'].includes(p.status) && Date.parse(f.now) - Date.parse(p.at) <= PROOF_MAX_AGE_DAYS * 86400_000 && Date.parse(p.at) <= Date.parse(f.now));
    return [
      c('test_recipient', 'Interner Testempfänger', Boolean(rec), `hinterlegt (${rec})`, 'kein freigegebener interner Testempfänger hinterlegt'),
      c('test_proof', 'Zustellnachweis interner Test', fresh, `zugestellt am ${fmtDate(p?.at)}`, rec ? `kein vom Anbieter bestätigter Testversand der letzten ${PROOF_MAX_AGE_DAYS} Tage` : 'erst nach Hinterlegung eines Testempfängers möglich'),
    ];
  };
  const smsAlpha = Boolean(f.sms.sender && !/^\+\d+$/.test(f.sms.sender));
  const mb = f.email.replyMailbox;
  const mbFresh = Boolean(mb?.connected && mb.lastRun && Date.parse(f.now) - Date.parse(mb.lastRun) <= REPLY_SYNC_MAX_AGE_MIN * 60_000);
  return {
    email: mk([
      c('keys', 'Zugang zum E-Mail-Anbieter (Resend)', f.email.keys, 'eingerichtet', 'Zugangsdaten fehlen'),
      c('domain', `Absenderdomain ${f.email.domain}`, f.email.domainVerified, 'beim Anbieter bestätigt', 'Domain ist beim Anbieter nicht bestätigt'),
      c('webhook', 'Zustellrückmeldungen registriert', f.email.webhookEnabled, 'aktiv', 'die Rückmeldeadresse ist beim Anbieter nicht aktiv – Zustellung, Fehler und Öffnung würden nie gemeldet'),
      c('webhook_secret', 'Signaturschlüssel der Rückmeldungen', f.email.webhookSecretOk ?? null, 'stimmt mit dem Eintrag beim Anbieter überein', 'der hinterlegte Signaturschlüssel passt nicht zum Rückmelde-Eintrag beim Anbieter – echte Zustell- und Fehlermeldungen werden abgewiesen'),
      c('webhook_auth', 'Rückmeldungen nur mit Signatur', f.email.webhookRejectsUnsigned, 'unsignierte Meldungen werden abgewiesen', 'Signaturprüfung nicht nachgewiesen'),
      ...proof('email'),
      c('open', 'Öffnungssignal', true, 'eigenes Signal je einzelner Sonderangebots-Mail, nur bei dokumentierter Berechtigung des Empfängers – Indiz, keine Lesebestätigung', '', false),
      c('inbound', 'Antworten per E-Mail', mb === undefined ? null : mbFresh, `Antworten an ${mb?.address} werden stündlich automatisch zugeordnet (Sonderangebotsnummer vom bekannten Empfänger, sonst Warteschlange)`,
        mb?.address ? `Abgleich des Postfachs ${mb.address} ist nicht aktuell – Antworten bitte von Hand zuordnen` : 'automatische Zuordnung ist ausgeschaltet – Antworten bitte von Hand zuordnen', false),
    ]),
    sms: mk([
      c('config', 'Zugang zum SMS-Anbieter (Twilio)', f.sms.configured, 'eingerichtet', 'Zugangsdaten oder Absender fehlen'),
      c('account', 'Anbieterkonto', f.sms.accountActive, 'aktiv', 'Konto nicht aktiv'),
      c('callback', 'Zustellrückmeldungen nur mit Signatur', f.sms.callbackAuth, 'signierte Meldung angenommen, gefälschte abgewiesen', 'Signaturprüfung der Rückmeldeadresse nicht nachgewiesen'),
      ...(smsAlpha ? [] : [c('inbound', 'Antworten und STOP per SMS', f.sms.inboundUrlOk, 'Eingang ist auf AlixWork geschaltet', 'Eingang der Absendernummer ist beim Anbieter nicht auf AlixWork geschaltet')]),
      ...proof('sms'),
      ...(smsAlpha ? [c('reply', 'Antworten und STOP per SMS', false, '', `Absender „${f.sms.sender}“ ist ein Name – darauf kann technisch niemand antworten; Abmeldung läuft über den Link`, false)] : []),
      ...(smsAlpha ? [c('reply_number', 'Antwortfähige deutsche Nummer', f.sms.replyNumbers === undefined || f.sms.replyNumbers === null ? null : f.sms.replyNumbers > 0, `${f.sms.replyNumbers} deutsche Nummer(n) mit SMS-Empfang im SMS-Konto – Umstellung des Absenders nur nach ausdrücklicher Freigabe`, 'im SMS-Konto ist keine deutsche Nummer mit SMS-Empfang vorhanden – Antworten und STOP per SMS bleiben unmöglich', false)] : []),
      c('read', 'Lesebestätigung', false, '', 'bei SMS technisch nicht verfügbar – nur zugestellt oder fehlgeschlagen', false),
      c('countries', 'Zielländer', f.sms.prefixes.length > 0, `freigegeben: ${f.sms.prefixes.join(', ')}`, 'kein Zielland freigegeben', true),
    ]),
    whatsapp: mk([
      c('sender', 'WhatsApp-Absender (Twilio)', f.whatsapp.sender ? f.whatsapp.senderOnline : false, `${f.whatsapp.sender} ist online`, 'kein aktiver WhatsApp-Absender gefunden'),
      c('inbound', 'Antworten und STOP', f.whatsapp.inboundUrlOk, 'Eingang ist auf AlixWork geschaltet', 'Eingang des Absenders ist nicht auf AlixWork geschaltet'),
      c('template', 'Genehmigte Marketing-Vorlage', f.whatsapp.template ? f.whatsapp.template.status === 'approved' && f.whatsapp.template.category.toUpperCase() === 'MARKETING' : false,
        `„${f.whatsapp.template?.name}“ ist genehmigt`, f.whatsapp.template ? `Vorlage „${f.whatsapp.template.name}“ hat den Stand „${f.whatsapp.template.status}“ (${f.whatsapp.template.category})` : 'keine Vorlage eingereicht oder ausgewählt'),
      c('callback', 'Zustell- und Lesemeldungen nur mit Signatur', f.whatsapp.callbackAuth, 'signierte Meldung angenommen, gefälschte abgewiesen', 'Signaturprüfung der Rückmeldeadresse nicht nachgewiesen'),
      ...proof('whatsapp'),
      ...(f.whatsapp.separateAccount ? [c('account', 'Anbieterkonto', false, '', 'WhatsApp läuft über ein anderes Twilio-Konto als SMS – Absender, Vorlage und Signaturprüfung werden gegen das WhatsApp-Konto geprüft', false)] : []),
      c('consent', 'Einwilligungen', (f.whatsapp.marketingConsents ?? 0) > 0, `${f.whatsapp.marketingConsents} hinterlegte Werbe-Einwilligungen`, 'keine hinterlegte Werbe-Einwilligung – jeder Empfänger braucht einen eigenen Nachweis', false),
    ]),
  };
}

// ---------- Übernahme in den Vertragsabschluss ----------
/** Bisheriger Netto-/Bruttopreis eines Angebots nach vorhandenen Rabatten (gleiche Regel wie priceOffer). */
export function baseTotals(src: PriceSource): { net: number; gross: number } | null {
  const gross = src.priceMode !== 'net';
  const raw = Array.isArray(src.lines) ? src.lines.filter((l) => l && typeof l === 'object') as any[] : [];
  if (!raw.length) return null;
  let n = 0, g = 0;
  for (const l of raw) {
    const tax = num(l.tax_percentage);
    const d = calcLineDiscount(l);
    const net = gross ? d.lineTotal / (1 + tax / 100) : d.lineTotal;
    n += net; g += net * (1 + tax / 100);
  }
  if (!(g > 0)) return null;
  const f = 1 - Math.min(Math.max(0, num(src.paymentDiscount)), g) / g;
  return { net: r2(n * f), gross: r2(g * f) };
}
export interface ContractLo { id: string; lo_number: string; original_offer_number: string; new_net: unknown; new_gross: unknown; old_gross: unknown; savings_gross: unknown; valid_until: unknown }
/**
 * Verknüpfter Entwurf für den bestehenden Vertragsabschluss: Positionen und Bedingungen unverändert,
 * der Zusatzrabatt wird ausschließlich als Rabatt der Zahlungsvereinbarung ergänzt. Nie Unterschrift oder Freigabe.
 */
export function contractSnapshot(original: any, lo: ContractLo, ids: { offerNumber: string; caseNumber: string | null; today: string; nowIso: string }):
  { ok: true; snapshot: any; rateCheck: boolean } | { ok: false; error: string } {
  if (!original || typeof original !== 'object' || !Array.isArray(original.lines)) return { ok: false, error: 'Originalangebot nicht lesbar' };
  const pay = original.payment && typeof original.payment === 'object' ? original.payment : {};
  const discount = r2(Math.max(0, num(pay.discount)) + num(lo.savings_gross));
  const t = baseTotals({ priceMode: original.priceMode, lines: original.lines, paymentDiscount: discount });
  if (!t || Math.abs(t.gross - num(lo.new_gross)) > 0.02 || Math.abs(t.net - num(lo.new_net)) > 0.02) {
    return { ok: false, error: 'Der Sonderpreis lässt sich nicht verlustfrei als Angebotsrabatt abbilden (z. B. Positionsrabatte bei gemischten Steuersätzen) – bitte den Entwurf von Hand anlegen' };
  }
  const rateCheck = num(pay.rate) > 0 || (typeof pay.type === 'string' && !['', 'Direktkauf'].includes(pay.type));
  const note = `Letztes Sonderangebot ${lo.lo_number} zu ${lo.original_offer_number}: ${fmtMoney(lo.new_gross)} statt ${fmtMoney(lo.old_gross)}`;
  const snapshot = {
    ...original,
    lead_id: undefined,
    offerNumber: ids.offerNumber, caseNumber: ids.caseNumber, offerDate: ids.today, createdAt: ids.nowIso,
    validUntil: /^\d{4}-\d{2}-\d{2}$/.test(String(lo.valid_until)) ? lo.valid_until : original.validUntil,
    status: 'draft', signedAt: undefined, approvalStatus: 'pending', approvedAt: null, approvedBy: null, approvalNote: null,
    payment: { ...pay, type: pay.type ?? 'Direktkauf', discount, discountMode: 'eur', discountInput: discount },
    listNote: rateCheck ? `${note} · Monatsrate/Finanzierung vor Unterschrift neu berechnen` : note,
    lastOffer: { lo_id: lo.id, lo_number: lo.lo_number, original: lo.original_offer_number, savings_gross: num(lo.savings_gross), new_gross: num(lo.new_gross), rateCheck },
  };
  return { ok: true, snapshot, rateCheck };
}

// ---------- WhatsApp-Vorlage ----------
/** Fester Wortlaut der Marketing-Vorlage; Platzhalter in fester Reihenfolge, Abmeldehinweis am Ende. */
export const WA_TEMPLATE_NAME = 'alix_letztes_sonderangebot_v1';
export const WA_TEMPLATE_BODY = 'Guten Tag {{1}}, zu Ihrem Angebot {{2}} ({{3}}) erhalten Sie unser letztes Sonderangebot: {{4}} statt {{5}}. Sie sparen {{6}}. Der Sonderpreis gilt bis {{7}}. Ihr Sonderangebot finden Sie hier: {{8}} – Antworten Sie mit STOP, wenn Sie keine Angebote mehr per WhatsApp wünschen.';
export function waTemplateVariables(v: TemplateVars): Record<string, string> {
  return { '1': v.kunde || 'Kunde', '2': v.original, '3': v.produkt, '4': v.neuer_preis, '5': v.alter_preis, '6': v.ersparnis, '7': v.gueltig_bis, '8': v.link };
}
export function waTemplateText(v: TemplateVars): string {
  const vars = waTemplateVariables(v);
  return WA_TEMPLATE_BODY.replace(/\{\{(\d)\}\}/g, (_m, k: string) => vars[k] ?? '');
}
export const WA_TEMPLATE_SAMPLES: Record<string, string> = { '1': 'Studio Beispiel', '2': 'ANG-2026-00001', '3': 'Alix Gerät', '4': '9.900,00 €', '5': '11.900,00 €', '6': '2.000,00 €', '7': '31.12.2026', '8': 'https://app.alixwork.de/sonderangebot/beispiel' };
