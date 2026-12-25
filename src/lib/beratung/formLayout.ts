import { supabase } from '@/integrations/supabase/client';
import type { BeratungFormKey } from './formSettings';

export const BERATUNG_LAYOUT_KEY = 'beratung_layout';

/** Beschreibung eines fest im Wizard implementierten Schritts. */
export type BeratungStepDef = {
  /** Interne, unveränderliche Schritt-ID (entspricht dem Index im Wizard-Code). */
  id: number;
  /** Anzeigename in der Verwaltung. */
  name: string;
  /** Kurzbeschreibung der Abfrage. */
  note: string;
  /** Schritte, die nicht ausgeblendet werden dürfen (Pflichtdaten). */
  required?: boolean;
};

export const STANDARD_STEP_DEFS: BeratungStepDef[] = [
  { id: 1, name: 'Interessen', note: 'Mehrfachauswahl der Anwendungsbereiche', required: true },
  { id: 2, name: 'Wunschgerät', note: 'Auswahl Alix Lasers / Alix Beauty Modell' },
  { id: 3, name: 'Weitere Interessen', note: 'Optionale Zusatzinteressen' },
  { id: 4, name: 'Lieferzeitraum', note: 'Wunschzeitraum der Lieferung', required: true },
  { id: 5, name: 'Name & Studio', note: 'Vor-/Nachname, Studio in Deutschland, NISV', required: true },
  { id: 6, name: 'Firma', note: 'Firmenname, Neueröffnung, Bestehensdauer' },
  { id: 7, name: 'Telefon', note: 'Ländervorwahl und Rufnummer', required: true },
  { id: 8, name: 'Finanzierung / Flex', note: 'Preis, Anzahlung, Laufzeit, Plan' },
  { id: 9, name: 'E-Mail', note: 'E-Mail-Adresse', required: true },
  { id: 10, name: 'Beratungsart', note: 'Vor Ort, Telefon, Video …', required: true },
  { id: 11, name: 'Nachricht', note: 'Freitext des Interessenten' },
  { id: 12, name: 'Einwilligungen', note: 'Datenschutz, Kontaktaufnahme, Captcha', required: true },
  { id: 13, name: 'Bewertung', note: 'Service-Bewertung' },
];

export const PREMIUM_STEP_DEFS: BeratungStepDef[] = [
  { id: 2, name: 'Anwendung', note: 'Sechs Anwendungskategorien einschließlich ALIX Beauty und Luxme Germany', required: true },
  { id: 3, name: 'Bedarf & System', note: 'Lieferzeitraum, Beratungsart, weitere Interessen', required: true },
  { id: 1, name: 'Profil', note: 'Name, Firma, E-Mail, Telefon', required: true },
  { id: 5, name: 'Ihre Nachricht', note: 'Optionale Nachricht, maximal 2000 Zeichen', required: true },
  { id: 4, name: 'Abschluss', note: 'Datenschutzhinweise, Captcha und Anfrage absenden', required: true },
];

export function stepDefs(form: BeratungFormKey): BeratungStepDef[] {
  return form === 'premium' ? PREMIUM_STEP_DEFS : STANDARD_STEP_DEFS;
}

export type BeratungStepOverride = {
  /** Ersetzt die Überschrift des Schritts. */
  title?: string;
  /** Ersetzt den Hinweistext/Untertitel des Schritts. */
  sub?: string;
  /** Schritt ausblenden. */
  hidden?: boolean;
};

export type BeratungFieldOverride = {
  /** Ersetzt die Feldbezeichnung. */
  label?: string;
  /** Ersetzt den Platzhaltertext. */
  placeholder?: string;
  /** Feld ausblenden (nur für optionale Felder). */
  hidden?: boolean;
};

export type BeratungFormLayout = {
  /** Reihenfolge der Schritt-IDs. */
  order: number[];
  /** Überschreibungen je Schritt-ID. */
  steps: Record<string, BeratungStepOverride>;
  /** Überschreibungen für die Startseite des Wizards. */
  intro?: { title?: string; sub?: string; cta?: string };
  /** Optionslisten (Reihenfolge, ausgeblendete und zusätzliche Optionen). */
  options?: Record<string, { order?: string[]; hidden?: string[]; extra?: string[] }>;
  /** Profildaten-Felder (Bezeichnung, Platzhalter, Sichtbarkeit). */
  fields?: Record<string, BeratungFieldOverride>;
};


export type BeratungLayoutConfig = Record<BeratungFormKey, BeratungFormLayout>;

export function defaultLayout(form: BeratungFormKey): BeratungFormLayout {
  return { order: stepDefs(form).map((s) => s.id), steps: {}, intro: {}, options: {}, fields: {} };
}


export const BERATUNG_LAYOUT_DEFAULTS: BeratungLayoutConfig = {
  standard: defaultLayout('standard'),
  premium: defaultLayout('premium'),
};

/** Normalisiert eine gespeicherte Konfiguration (fehlende/unbekannte Schritte korrigieren). */
export function normalizeLayout(form: BeratungFormKey, raw: unknown): BeratungFormLayout {
  const defs = stepDefs(form);
  const valid = defs.map((d) => d.id);
  const cfg = (raw || {}) as Partial<BeratungFormLayout>;
  const order = Array.isArray(cfg.order) ? cfg.order.filter((n) => valid.includes(n)) : [];
  for (const id of valid) if (!order.includes(id)) {
    if (form === 'premium' && id === 5) order.splice(order.indexOf(1) + 1, 0, id);
    else order.push(id);
  }
  if (form === 'premium') {
    const withoutFinish = [...new Set(order.filter((id) => id !== 4))];
    order.splice(0, order.length, ...withoutFinish, 4);
  }
  return {
    order,
    steps: cfg.steps || {},
    intro: cfg.intro || {},
    options: cfg.options || {},
    fields: cfg.fields || {},
  };

}

export async function loadBeratungLayout(): Promise<BeratungLayoutConfig> {
  try {
    const { data } = await (supabase as any)
      .from('app_settings')
      .select('value')
      .eq('key', BERATUNG_LAYOUT_KEY)
      .maybeSingle();
    const parsed = !data?.value
      ? {}
      : typeof data.value === 'string'
        ? JSON.parse(data.value)
        : data.value;
    return {
      standard: normalizeLayout('standard', parsed?.standard),
      premium: normalizeLayout('premium', parsed?.premium),
    };
  } catch {
    return BERATUNG_LAYOUT_DEFAULTS;
  }
}

export async function loadBeratungLayoutFor(form: BeratungFormKey): Promise<BeratungFormLayout> {
  const cfg = await loadBeratungLayout();
  return cfg[form];
}

export async function saveBeratungLayout(cfg: BeratungLayoutConfig) {
  return (supabase as any).from('app_settings').upsert(
    { key: BERATUNG_LAYOUT_KEY, value: JSON.stringify(cfg), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  );
}

/** Schritte, die immer am Ende stehen müssen (Abschluss/Absenden). */
export const BERATUNG_TAIL_STEPS: Record<BeratungFormKey, number[]> = {
  standard: [12, 13],
  premium: [4],
};

/** Sichtbare Schrittfolge (IDs) in konfigurierter Reihenfolge. */
export function visibleSequence(form: BeratungFormKey, layout: BeratungFormLayout | null): number[] {
  const defs = stepDefs(form);
  const l = form === 'premium' ? normalizeLayout(form, layout) : layout ?? defaultLayout(form);
  const seq = l.order.filter((id) => {
    const def = defs.find((d) => d.id === id);
    if (!def) return false;
    if (def.required) return true;
    return !l.steps?.[String(id)]?.hidden;
  });
  const base = seq.length ? seq : defs.map((d) => d.id);
  // Abschluss-Schritte immer ans Ende — sonst landet der „Absenden"-Button
  // auf einem Frage-Schritt und der Wizard lässt sich nicht mehr beenden.
  const tail = BERATUNG_TAIL_STEPS[form] ?? [];
  const head = base.filter((id) => !tail.includes(id));
  const end = tail.filter((id) => base.includes(id));
  return [...head, ...end];
}


/* ------------------------------------------------------------------ */
/* Optionslisten (Auswahlmöglichkeiten innerhalb der Schritte)         */
/* ------------------------------------------------------------------ */

export type BeratungOptionListDef = {
  /** Interner Schlüssel der Liste. */
  key: string;
  /** Anzeigename in der Verwaltung. */
  name: string;
  /** Zugehöriger Schritt (nur informativ). */
  stepId: number;
  /** Werkseinstellung der Optionen. */
  defaults: string[];
};

export const DEFAULT_DELIVERY = ['schnellstmöglich', '2–4 Wochen', '4–8 Wochen', 'mehr als 8 Wochen'];
export const DEFAULT_ADDITIONAL = [
  'NiSV Ausbildung',
  'Laserschulung',
  'Finanzierungsmöglichkeiten',
  'Mietkauf / Miete / Smart Impulse',
  'Katalog anfordern',
];
export const DEFAULT_CONSULTATION = [
  'Telefonische Beratung',
  'WhatsApp Beratung',
  'Studio Beratung',
  'Alix Showroom',
  'Videoberatung',
];
export const DEFAULT_INTERESTS = [
  'Haarentfernung',
  'Gesichtsbehandlungen',
  'Körperbehandlungen',
  'Medical Department',
  'Professional Kurs',
  'Alix Academy',
];

export const STANDARD_OPTION_LISTS: BeratungOptionListDef[] = [
  { key: 'interests', name: 'Interessen', stepId: 1, defaults: DEFAULT_INTERESTS },
  { key: 'additional', name: 'Weitere Interessen', stepId: 3, defaults: DEFAULT_ADDITIONAL },
  { key: 'delivery', name: 'Lieferzeitraum', stepId: 4, defaults: DEFAULT_DELIVERY },
  { key: 'consultation', name: 'Beratungsart', stepId: 10, defaults: DEFAULT_CONSULTATION },
];

export const PREMIUM_OPTION_LISTS: BeratungOptionListDef[] = [
  { key: 'delivery', name: 'Lieferzeitraum', stepId: 3, defaults: DEFAULT_DELIVERY },
  { key: 'consultation', name: 'Beratungsart', stepId: 3, defaults: DEFAULT_CONSULTATION },
  { key: 'additional', name: 'Weitere Interessen', stepId: 3, defaults: DEFAULT_ADDITIONAL },
];

export function optionLists(form: BeratungFormKey): BeratungOptionListDef[] {
  return form === 'premium' ? PREMIUM_OPTION_LISTS : STANDARD_OPTION_LISTS;
}

export type BeratungOptionConfig = {
  /** Reihenfolge der Optionen (Werte). */
  order?: string[];
  /** Ausgeblendete Optionen (Werte). */
  hidden?: string[];
  /** Zusätzlich angelegte Optionen (Werte). */
  extra?: string[];
};

/** Ermittelt die anzuzeigenden Optionen einer Liste. */
export function resolveOptions(
  layout: BeratungFormLayout | null | undefined,
  key: string,
  defaults: string[],
): string[] {
  const cfg = (layout?.options?.[key] || {}) as BeratungOptionConfig;
  const all = [...defaults, ...(cfg.extra || []).filter((e) => !defaults.includes(e))];
  const ordered = [
    ...(cfg.order || []).filter((o) => all.includes(o)),
    ...all.filter((o) => !(cfg.order || []).includes(o)),
  ];
  const hidden = new Set(cfg.hidden || []);
  const visible = ordered.filter((o) => !hidden.has(o));
  return visible.length ? visible : defaults;
}

/* ------------------------------------------------------------------ */
/* Profildaten-Felder (Name, Firma, E-Mail, Telefon …)                 */
/* ------------------------------------------------------------------ */

export type BeratungFieldDef = {
  /** Interner Feldschlüssel. */
  key: string;
  /** Anzeigename in der Verwaltung. */
  name: string;
  /** Zugehöriger Schritt. */
  stepId: number;
  /** Pflichtfeld – kann nicht ausgeblendet werden. */
  required?: boolean;
  /** Feld hat einen Platzhaltertext. */
  hasPlaceholder?: boolean;
};

export const STANDARD_PROFILE_FIELDS: BeratungFieldDef[] = [
  { key: 'first_name', name: 'Vorname', stepId: 5, required: true },
  { key: 'last_name', name: 'Nachname', stepId: 5, required: true },
  { key: 'studio_in_germany', name: 'Studio in Deutschland (inkl. NISV)', stepId: 5 },
  { key: 'company', name: 'Firmenname', stepId: 6, hasPlaceholder: true },
  { key: 'phone', name: 'Telefon', stepId: 7, required: true, hasPlaceholder: true },
  { key: 'email', name: 'E-Mail', stepId: 9, required: true, hasPlaceholder: true },
  { key: 'message', name: 'Nachricht', stepId: 11 },
];

export const PREMIUM_PROFILE_FIELDS: BeratungFieldDef[] = [
  { key: 'first_name', name: 'Vorname', stepId: 1, required: true },
  { key: 'last_name', name: 'Nachname', stepId: 1, required: true },
  { key: 'company', name: 'Firma', stepId: 1, hasPlaceholder: true },
  { key: 'email', name: 'E-Mail', stepId: 1, required: true, hasPlaceholder: true },
  { key: 'phone', name: 'Telefon', stepId: 1, required: true, hasPlaceholder: true },
];

export function profileFields(form: BeratungFormKey): BeratungFieldDef[] {
  return form === 'premium' ? PREMIUM_PROFILE_FIELDS : STANDARD_PROFILE_FIELDS;
}

export function fieldOverride(
  layout: BeratungFormLayout | null | undefined,
  key: string,
): BeratungFieldOverride {
  return (layout?.fields?.[key] || {}) as BeratungFieldOverride;
}

/** Bezeichnung eines Feldes (mit Standardwert). */
export function fieldLabel(
  layout: BeratungFormLayout | null | undefined,
  key: string,
  fallback: string,
): string {
  const o = fieldOverride(layout, key);
  return o.label?.trim() ? o.label : fallback;
}

/** Platzhalter eines Feldes (mit Standardwert). */
export function fieldPlaceholder(
  layout: BeratungFormLayout | null | undefined,
  key: string,
  fallback?: string,
): string | undefined {
  const o = fieldOverride(layout, key);
  return o.placeholder?.trim() ? o.placeholder : fallback;
}

/** Sichtbarkeit eines Feldes – Pflichtfelder sind immer sichtbar. */
export function isFieldVisible(
  form: BeratungFormKey,
  layout: BeratungFormLayout | null | undefined,
  key: string,
): boolean {
  const def = profileFields(form).find((f) => f.key === key);
  if (def?.required) return true;
  return fieldOverride(layout, key).hidden !== true;
}
