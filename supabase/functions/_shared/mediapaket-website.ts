// Mediapaket – Website-Automatisierung: pure rules shared by the edge function and the preview.
// No I/O here, so data selection, job states and the yearly billing calendar stay testable.

export const LOVABLE_WORKSPACE_ID = 'workspace_01knx907vcf3ht1w8rn1qttby5';
export const LOVABLE_WORKSPACE_NAME = 'Alix Kunden Projekte';
export const STATE_KEY_PREFIX = 'mediapaket_website:';
export const HISTORY_PROMPT = 'website_prompt';
export const HISTORY_EVENT = 'website_job_event';
export const stateKey = (mpId: string) => `${STATE_KEY_PREFIX}${mpId}`;

type Row = Record<string, any>;
const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const pick = (row: Row | null | undefined, keys: string[]): Row => {
  const out: Row = {};
  for (const k of keys) { const v = row?.[k]; if (Array.isArray(v) ? v.length : txt(v) || typeof v === 'boolean') out[k] = Array.isArray(v) || typeof v === 'boolean' ? v : txt(v); }
  return out;
};

export interface WebsiteSource {
  root: Row; studio?: Row | null; contact?: Row | null; branding?: Row | null;
  hours?: Row[]; treatments?: Row[]; prices?: Row[]; team?: Row[]; files?: Row[];
  customer?: Row | null;
}
export interface WebsiteBrief {
  business: Row; contact: Row; address: Row; socials: Row; domain: Row; branding: Row;
  opening_hours: Row[]; treatments: Row[]; prices: Row[]; team: Row[]; media: Row[];
  legal: { confirmed: Row; missing: string[] };
  from_master: string[]; language: string; country: string;
}

/** Only publishable fields are allowlisted; internal notes, IDs, storage paths and finance data never enter the brief. */
export function buildBrief(src: WebsiteSource): WebsiteBrief {
  const { root, studio, contact, branding, customer } = src;
  const fromMaster: string[] = [];
  const master = (label: string, own: string, fallback: unknown) => {
    if (own) return own; const f = txt(fallback); if (f) fromMaster.push(label); return f;
  };
  const bill = (customer?.billing_address ?? {}) as Row;
  const business = {
    ...pick(studio, ['company_name_website', 'slogan', 'preferred_salutation', 'preferred_tone']),
    name: master('Firmenname', txt(studio?.company_name_website) || txt(studio?.studio_name) || txt(contact?.studio_name) || txt(contact?.company_name) || txt(root.studio_name), customer?.company_name),
    owner: txt(contact?.contact_name) || txt(studio?.contact_name),
  };
  const contactOut = {
    phone: master('Telefon', txt(contact?.phone), customer?.phone), email: master('E-Mail', txt(contact?.email), customer?.email),
    ...pick(contact, ['mobile', 'whatsapp', 'booking_url', 'google_business_url', 'preferred_contact_channel']),
  };
  const street = [txt(contact?.street), txt(contact?.house_number)].filter(Boolean).join(' ') || txt(contact?.address_line);
  const address = {
    street: master('Straße', street, bill.address ?? bill.street), postal_code: master('PLZ', txt(contact?.postal_code), bill.zip ?? bill.postal_code),
    city: master('Ort', txt(contact?.city), bill.city), ...pick(contact, ['address_extra', 'state', 'country']),
  };
  const visible = (rows: Row[] | undefined) => (rows ?? []).filter((r) => r.show_on_website !== false && r.active !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const legalConfirmed = pick({ company: txt(contact?.company_name), owner: business.owner, street: address.street, postal_code: address.postal_code, city: address.city, email: contactOut.email, phone: contactOut.phone }, ['company', 'owner', 'street', 'postal_code', 'city', 'email', 'phone']);
  const legalMissing = ['Rechtsform und vertretungsberechtigte Person', 'Umsatzsteuer-ID oder Kleinunternehmerhinweis', 'Handelsregister/zuständige Aufsichtsbehörde (falls zutreffend)', 'Datenschutz-Verantwortlicher und Auftragsverarbeiter']
    .concat(['company', 'street', 'postal_code', 'city', 'email'].filter((k) => !legalConfirmed[k]).map((k) => `Impressum: ${k}`));
  return {
    business: pick(business, Object.keys(business)), contact: pick(contactOut, Object.keys(contactOut)), address: pick(address, Object.keys(address)),
    socials: pick(contact, ['instagram', 'tiktok', 'facebook', 'youtube', 'linkedin', 'website']),
    domain: pick(studio, ['desired_domain', 'alternative_domain', 'existing_domain', 'domain_registered']),
    branding: pick(branding, ['about_me', 'studio_description', 'company_philosophy', 'qualifications', 'certificates', 'professional_experience', 'languages', 'focus_areas', 'team_intro', 'preferred_writing_style', 'preferred_tone', 'preferred_colors', 'excluded_colors', 'preferred_styles', 'preferred_fonts', 'corporate_design_notes', 'slogan', 'claims', 'website_examples_positive', 'website_examples_negative', 'visual_language', 'target_group', 'target_age_group', 'regional_focus', 'unique_selling_points', 'main_message', 'legally_reviewed_claims', 'other_requirements']),
    opening_hours: (src.hours ?? []).map((h) => pick(h, ['weekday', 'closed', 'first_start', 'first_end', 'second_start', 'second_end', 'by_appointment', 'holiday_note', 'booking_link'])),
    treatments: visible(src.treatments).map((t) => pick(t, ['treatment_name', 'category', 'description', 'duration_minutes', 'price', 'target_group', 'device_or_method'])),
    prices: visible(src.prices).map((p) => pick(p, ['category', 'treatment_name', 'description', 'duration_minutes', 'regular_price', 'promotional_price', 'package_price', 'body_area'])),
    team: visible(src.team).map((m) => pick(m, ['first_name', 'last_name', 'role', 'biography', 'qualifications', 'treatments'])),
    media: (src.files ?? []).filter((f) => f.scope !== 'internal' && f.approval_status !== 'rejected')
      .map((f) => pick(f, ['category', 'original_filename', 'mime_type', 'description'])),
    legal: { confirmed: legalConfirmed, missing: legalMissing },
    from_master: fromMaster, language: txt(root.language) || 'de', country: txt(root.country) || txt(contact?.country) || 'DE',
  };
}

export interface Completeness { percent: number; missing_required: string[]; missing_optional: string[]; ready: boolean }
export function completeness(b: WebsiteBrief): Completeness {
  const required: [string, boolean][] = [
    ['Firmen-/Studioname', !!b.business.name], ['Telefon oder E-Mail', !!(b.contact.phone || b.contact.email)],
    ['Anschrift (Straße, PLZ, Ort)', !!(b.address.street && b.address.postal_code && b.address.city)],
    ['Behandlungen oder Preisliste', b.treatments.length + b.prices.length > 0],
    ['Beschreibung (Studio / Über mich)', !!(b.branding.studio_description || b.branding.about_me)],
  ];
  const optional: [string, boolean][] = [
    ['Öffnungszeiten', b.opening_hours.length > 0], ['Logo / Originalbilder', b.media.length > 0], ['Farben / Stil', !!(b.branding.preferred_colors || b.branding.preferred_styles)],
    ['Domainwunsch', !!(b.domain.desired_domain || b.domain.existing_domain)], ['Social-Media-Profile', Object.keys(b.socials).length > 0],
    ['Buchungs-/Kontaktwunsch', !!(b.contact.booking_url || b.contact.preferred_contact_channel)], ['Zielgruppe', !!b.branding.target_group], ['Slogan / Kernbotschaft', !!(b.business.slogan || b.branding.slogan || b.branding.main_message)],
  ];
  const all = [...required, ...optional];
  const missing_required = required.filter(([, ok]) => !ok).map(([l]) => l);
  return { percent: Math.round((all.filter(([, ok]) => ok).length / all.length) * 100), missing_required, missing_optional: optional.filter(([, ok]) => !ok).map(([l]) => l), ready: missing_required.length === 0 };
}

export const PROMPT_SYSTEM = [
  'Du bist Creative Director und Senior-Webentwickler. Schreibe EINEN vollständigen, sofort verwendbaren Build-Prompt für Lovable (KI-Webseitenbau) für genau dieses Unternehmen.',
  'Der Prompt muss individuell sein – kein austauschbares Template: leite Layout-Idee, typografisches Konzept, Farbwelt, Bildsprache und Navigation erkennbar aus Branche, Zielgruppe, Tonalität, Region und den Stilwünschen dieses Kunden ab und begründe sie kurz.',
  'Pflichtinhalte: Seitenstruktur und Navigation, Abschnitte mit den echten Texten/Leistungen/Preisen/Öffnungszeiten, klare Handlungsaufforderungen, klickbare Kontakte (tel:, mailto:, WhatsApp/Buchungslink nur wenn angegeben), lokale SEO (Titel, Beschreibung, strukturierte Ortsangaben), mobile-first und responsiv, barrierearm (Kontraste, Alt-Texte, Tastatur), schnelle Ladezeit, DSGVO-konforme Kontaktmöglichkeit nur soweit Daten vorliegen.',
  'Strikte Regeln: Verwende ausschließlich die gelieferten Angaben. Erfinde nichts – keine Bewertungen, Auszeichnungen, Zahlen, Team-Mitglieder oder Preise. Keine medizinischen Heil- oder Wirkversprechen. Nur die gelisteten Originalmedien des Kunden einplanen, keine Stock- oder Fremdbilder; fehlende Bilder als klar benannte Platzhalter kennzeichnen.',
  'Impressum und Datenschutz nur aus bestätigten Angaben aufbauen; alles unter „legal.missing“ als sichtbar markierte „Noch zu ergänzen“-Stelle ausweisen. Keine internen Kennungen, Rechnungs-, Zahlungs- oder Notizdaten erwähnen. Website nicht veröffentlichen und keine Domain registrieren.',
  'Antworte nur mit dem fertigen Prompt in der Sprache des Kunden, ohne Vorrede.',
].join('\n');

export function promptInput(b: WebsiteBrief, extras: string, changeRequest = ''): string {
  return [`Kundendaten (JSON, vollständig und verbindlich):\n${JSON.stringify(b)}`,
    extras.trim() ? `Zusätzliche Wünsche vor Prompt-Erstellung:\n${extras.trim()}` : '',
    changeRequest.trim() ? `Änderungsanforderung für die bestehende Website (nur diese Änderungen umsetzen, Rest erhalten):\n${changeRequest.trim()}` : '',
  ].filter(Boolean).join('\n\n');
}

/** Manual emergency path when the AI service is unavailable; clearly labelled, never presented as the AI result. */
export function fallbackPrompt(b: WebsiteBrief, extras: string): string {
  const list = (rows: Row[], f: (r: Row) => string) => rows.map((r) => `- ${f(r)}`).join('\n') || '- (keine Angaben – als „Noch zu ergänzen“ kennzeichnen)';
  return [
    `Erstelle eine hochwertige, individuelle Website für „${b.business.name ?? 'Noch zu ergänzen'}“ (${b.address.city ?? 'Ort offen'}). Sprache: ${b.language}.`,
    `Stil und Farbwelt aus Kundenwunsch ableiten: ${JSON.stringify({ farben: b.branding.preferred_colors, ausgeschlossen: b.branding.excluded_colors, stil: b.branding.preferred_styles, schrift: b.branding.preferred_fonts, ton: b.branding.preferred_tone ?? b.business.preferred_tone, zielgruppe: b.branding.target_group })}`,
    `Texte: ${JSON.stringify({ slogan: b.business.slogan ?? b.branding.slogan, beschreibung: b.branding.studio_description, ueber_mich: b.branding.about_me, kernbotschaft: b.branding.main_message, usp: b.branding.unique_selling_points })}`,
    `Behandlungen:\n${list(b.treatments, (t) => [t.treatment_name, t.description, t.duration_minutes && `${t.duration_minutes} Min.`, t.price && `${t.price} €`].filter(Boolean).join(' – '))}`,
    `Preise:\n${list(b.prices, (p) => [p.category, p.treatment_name, p.regular_price && `${p.regular_price} €`].filter(Boolean).join(' – '))}`,
    `Kontakt (klickbar): ${JSON.stringify({ ...b.contact, ...b.address })}`, `Öffnungszeiten: ${JSON.stringify(b.opening_hours)}`, `Social Media: ${JSON.stringify(b.socials)}`, `Domainwunsch: ${JSON.stringify(b.domain)}`,
    `Originalmedien des Kunden (nur diese verwenden): ${b.media.map((m) => m.original_filename).join(', ') || 'keine – Platzhalter kennzeichnen'}`,
    'Anforderungen: mobile-first, responsiv, barrierearm, schnelle Ladezeit, lokale SEO, klare Handlungsaufforderungen, DSGVO-konforme Kontaktmöglichkeit. Keine erfundenen Bewertungen oder Wirkversprechen, keine Fremdbilder.',
    `Impressum/Datenschutz nur aus bestätigten Angaben ${JSON.stringify(b.legal.confirmed)}; als „Noch zu ergänzen“ kennzeichnen: ${b.legal.missing.join('; ')}. Nicht veröffentlichen, keine Domain registrieren.`,
    extras.trim() ? `Zusätzliche Wünsche: ${extras.trim()}` : '',
  ].filter(Boolean).join('\n\n');
}

export function projectName(company: string, mpId: string): string {
  const base = (company || 'Kunde').replace(/[^\p{L}\p{N} &.\-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 48) || 'Kunde';
  return `${base} · MP-${mpId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

// ---------- Customer address under alix-web.com ----------
export const WEB_DOMAIN = 'alix-web.com';
/** Accept a bare public DNS hostname (or HTTPS origin), never a path, port, credential or IP. */
export function normalizeWebsiteDomain(input: string): string | null {
  const raw = input.trim();
  if (!raw || /[\s\\?#@]/.test(raw)) return null;
  const bare = raw.replace(/^https:\/\//i, '').replace(/\/$/, '');
  if (/[/:]/.test(bare)) return null;
  let host: string;
  try { host = new URL(`https://${bare}`).hostname.toLowerCase(); } catch { return null; }
  if (host.length > 253 || !/\.[a-z]{2,63}$/.test(host) || host.split('.').some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  if (/\.(local|internal|localhost|test|invalid|example)$/.test(host)) return null;
  if (host === WEB_DOMAIN) return null;
  if (host.endsWith(`.${WEB_DOMAIN}`) && !validDomainLabel(host.slice(0, -WEB_DOMAIN.length - 1))) return null;
  return host;
}
/** One row per label in the settings table: its unique key is the collision guard across all packages. */
export const DOMAIN_KEY_PREFIX = 'mediapaket_website_domain:';
export const domainKey = (label: string) => `${DOMAIN_KEY_PREFIX}${label}`;
export const RESERVED_LABELS = new Set(['www', 'mail', 'email', 'webmail', 'smtp', 'imap', 'pop', 'pop3', 'mx', 'ftp', 'sftp', 'ns', 'ns1', 'ns2', 'dns', 'api', 'app', 'apps', 'admin', 'administrator', 'root', 'auth', 'login', 'sso', 'id', 'account', 'accounts', 'portal', 'intern', 'internal', 'test', 'dev', 'staging', 'demo', 'preview', 'cdn', 'static', 'assets', 'media', 'files', 'status', 'support', 'help', 'hilfe', 'kontakt', 'blog', 'shop', 'store', 'pay', 'billing', 'rechnung', 'alix', 'alixweb', 'alix-web', 'alixwork', 'alix-work', 'alix-lasers', 'lovable', 'autodiscover', 'autoconfig', 'localhost', 'web', 'website', 'home', 'kunde', 'kunden', 'studio']);
/** Lower-case RFC 1123 label part: German umlauts transliterated, other accents stripped, everything else becomes one hyphen. */
export function domainSlug(text: string): string {
  return (text ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
export const validDomainLabel = (l: string) => /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$/.test(l) && !l.includes('--') && !RESERVED_LABELS.has(l);
/** Labels to try in order. Deterministic for a package, so a repeated request claims the same label again. */
export function domainCandidates(company: string, city: string, mpId: string): string[] {
  const cut = (s: string, n: number) => s.slice(0, n).replace(/-+$/, '');
  const name = cut(domainSlug(company), 40); const town = cut(domainSlug(city), 20);
  const tail = mpId.replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase() || 'kunde';
  const joined = name && town && !name.split('-').includes(town) ? `${name}-${town}` : name;
  const base = validDomainLabel(joined) ? joined : ''; // a reserved or too short name gets no numbered variants
  const out = base ? [base, ...Array.from({ length: 8 }, (_, i) => `${base}-${i + 2}`), `${base}-${tail}`] : [];
  out.push(`studio-${tail}`);
  return [...new Set(out)].filter(validDomainLabel);
}
/** reserved: nothing connected · connecting: Lovable lists the address, HTTPS not answering yet · reachable: answers, but not confirmed for this project · live: confirmed and answering. */
export type DomainStatus = 'reserved' | 'connecting' | 'reachable' | 'live';
export interface WebsiteDomain { label: string; host: string; reserved_at: string; status: DomainStatus; active_url: string | null; checked_at?: string | null; last_error?: string | null }
export const projectEditorUrl = (p: { id: string; editor_url?: string }) => p.editor_url ?? `https://lovable.dev/projects/${p.id}`;

// ---------- Job state ----------
export type JobStatus = 'idle' | 'starting' | 'building' | 'awaiting_input' | 'built' | 'failed' | 'uncertain';
export interface WebsiteState {
  v: 1; status: JobStatus; prompt_version: number;
  /** Server-written proof per prompt version (hash + editor); history rows without a match are ignored. */
  prompt_sigs?: Record<string, { h: string; by: string }>;
  lock?: { op_id: string; at: string } | null;
  project?: { id: string; name: string; editor_url?: string; preview_url?: string; created_at: string; manual?: boolean } | null;
  message?: { id: string; thread_id?: string; prompt_version: number; sent_at: string } | null;
  /** Uploaded original file IDs waiting for sequential delivery to this project; server-written only. */
  media_pending?: string[][];
  /** Target address; explicit confirmed changes reset all live evidence. */
  domain?: WebsiteDomain | null;
  domain_history?: { domain: WebsiteDomain | null; changed_at: string; changed_by: string; new_host: string }[];
  attempted_name?: string; last_error?: string | null; last_sync?: string | null; built_at?: string | null;
  /** Display hint only; the contract table and the invoice ledger are the source of truth for billing. */
  billing: { status: 'not_started' | 'blocked' | 'pending_activation' | 'active' | 'error'; blockers: string[]; service_start?: string | null; contract_id?: string | null };
}
export const emptyState = (): WebsiteState => ({ v: 1, status: 'idle', prompt_version: 0, billing: { status: 'not_started', blockers: [] } });
export const LOCK_TTL_MS = 5 * 60_000;
export function lockActive(s: WebsiteState, now: number): boolean {
  return !!s.lock && s.status === 'starting' && now - Date.parse(s.lock.at) < LOCK_TTL_MS;
}
/** What a start request may do. A dropped create call must be reconciled remotely before any new project. */
export function startDecision(s: WebsiteState, now: number): 'busy' | 'reconcile' | 'create' | 'send' {
  if (lockActive(s, now) || s.status === 'building' || (s.status === 'uncertain' && s.project?.id)) return 'busy';
  if (s.project?.id) return 'send';
  if (s.status === 'uncertain' || (s.status === 'starting' && s.attempted_name)) return 'reconcile';
  return 'create';
}
export function remoteToStatus(remote: string): JobStatus {
  if (remote === 'completed') return 'built';
  if (remote === 'awaiting_input') return 'awaiting_input';
  if (remote === 'error' || remote === 'stopped') return 'failed';
  return 'building';
}

// ---------- Yearly domain fee calendar (calendar days, Europe/Berlin, no holiday shifting) ----------
/** Confirmed by the owner (25.12.2026): 29.95 EUR NET for the first and every yearly invoice; website creation 0.00 EUR. */
export const DOMAIN_FEE_EUR = 29.95;
export const DOMAIN_FEE_TAX_BASIS = 'net' as const;
/** VAT is added on top with the rate the existing tenant/customer tax rules yield; the net amount never changes. */
export function feeAmounts(vatPercent: number): { net: number; tax: number; gross: number } {
  const tax = Math.round(DOMAIN_FEE_EUR * vatPercent) / 100;
  return { net: DOMAIN_FEE_EUR, tax, gross: Math.round((DOMAIN_FEE_EUR + tax) * 100) / 100 };
}
export const GENERATE_DAYS_BEFORE = 10;
export type TaxBasis = 'net' | 'gross';
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export function berlinDate(now: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
/** Anniversary of the original day; 29 February falls on the last day of February in non-leap years and returns to the 29th in leap years. */
export function anniversary(start: string, years: number): string {
  const { y, m, d } = parse(start); return iso(y + years, m, Math.min(d, daysIn(y + years, m)));
}
export function addDays(date: string, days: number): string {
  const { y, m, d } = parse(date); const t = new Date(Date.UTC(y, m - 1, d + days));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
export interface BillingCycle { index: number; generate_on: string; due_date: string; period_start: string; period_end: string; lines: { name: string; amount: number }[] }
export function billingCycle(serviceStart: string, index: number): BillingCycle {
  const due = anniversary(serviceStart, index);
  const fee = { name: 'Jahresgebühr Domain', amount: DOMAIN_FEE_EUR };
  return {
    index, due_date: due, generate_on: index === 0 ? due : addDays(due, -GENERATE_DAYS_BEFORE),
    period_start: due, period_end: addDays(anniversary(serviceStart, index + 1), -1),
    lines: index === 0 ? [{ name: 'Erstellung Webseite', amount: 0 }, fee] : [fee],
  };
}
export const cycleKey = (mpId: string, index: number) => `mpw-${mpId}-${index}`;
export interface Contract { service_start: string | null; status: 'active' | 'paused' | 'cancelled'; billed: number[]; tax_basis: TaxBasis | null; built: boolean; ended_on?: string | null }
/** Cycles to invoice today, including missed ones (late job run), never a cycle twice. */
export function dueCycles(c: Contract, today: string, maxCatchUp = 5): { cycles: BillingCycle[]; blockers: string[] } {
  const blockers: string[] = [];
  if (!c.built || !c.service_start) blockers.push('Website ist nicht als erfolgreich erstellt bestätigt');
  if (c.tax_basis !== DOMAIN_FEE_TAX_BASIS) blockers.push('Steuerbasis muss netto sein (29,95 € zzgl. MwSt.)');
  if (c.status !== 'active') blockers.push(c.status === 'paused' ? 'Vertrag ist pausiert' : 'Vertrag ist gekündigt');
  if (blockers.length || !c.service_start) return { cycles: [], blockers };
  const cycles: BillingCycle[] = [];
  for (let i = 0; cycles.length < maxCatchUp; i++) {
    const cy = billingCycle(c.service_start, i);
    if (cy.generate_on > today) break;
    if (c.ended_on && cy.period_start > c.ended_on) break;
    if (!c.billed.includes(i)) cycles.push(cy);
  }
  return { cycles, blockers };
}
export function nextCycle(c: Contract, today: string): BillingCycle | null {
  if (!c.service_start || c.status !== 'active') return null;
  for (let i = 0; i < 200; i++) { const cy = billingCycle(c.service_start, i); if (!c.billed.includes(i) && (cy.generate_on >= today || i === 0)) return cy; }
  return null;
}
