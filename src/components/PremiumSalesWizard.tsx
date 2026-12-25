import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Loader2, Send, Award, Sparkles, ShieldCheck, Clock, Infinity, Package, Headset, Euro, Percent, GraduationCap, Laptop, BadgeCheck, Megaphone, CalendarCheck, ClipboardCheck, Monitor, Files, Smartphone } from 'lucide-react';
import { cn } from '@/lib/utils';
import PremiumTurnstile from '@/components/PremiumTurnstile';
import { supabase } from '@/integrations/supabase/client';
import { loadBeratungFormOverride, type BeratungFormOverride } from '@/lib/beratung/formSettings';
import { loadBeratungLayoutFor, visibleSequence, defaultLayout, resolveOptions, fieldLabel, fieldPlaceholder, isFieldVisible, DEFAULT_ADDITIONAL, DEFAULT_DELIVERY, DEFAULT_CONSULTATION, type BeratungFormLayout } from '@/lib/beratung/formLayout';
import logoAsset from '@/assets/alix-lasers-logo-gold-new.png.asset.json';
import {
  PREMIUM_CATEGORIES,
  devicesForCategories,
  type PremiumCategory,
} from '@/lib/beratung-premium/categories';
import {
  EU_CODES,
  WORLD_CODES,
  CUSTOM_CODE,
  findCountry,
} from '@/lib/beratung-premium/country-codes';
import { usePremiumLang, tv, type PDict } from '@/i18n/premium-wizard';
import PremiumLanguageSwitcher from '@/components/PremiumLanguageSwitcher';

/**
 * ALIX Premium Beratung — zweite, eigenständige Beratungsstrecke (/beratung/premium).
 * Nutzt exakt dieselbe Angebots-/Lead-Logik wie /beratung (Edge Function
 * `sales-wizard-submit` → sales_leads → AlixWork Angebote). Kein eigenes Backend.
 */

const DELIVERY = ['schnellstmöglich', '2–4 Wochen', '4–8 Wochen', 'mehr als 8 Wochen'];

const ADDITIONAL = [
  'NiSV Ausbildung',
  'Laserschulung',
  'Finanzierungsmöglichkeiten',
  'Mietkauf / Miete / Smart Impulse',
  'Katalog anfordern',
];

const CONSULTATION = [
  'Telefonische Beratung',
  'WhatsApp Beratung',
  'Studio Beratung',
  'Alix Showroom',
  'Videoberatung',
];

// Ländervorwahlen: EU oben, dann weltweit (siehe country-codes.ts)


const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

function validateEmail(value: string, t: PDict): string | null {
  const v = value.trim();
  if (!v) return t.v_email_required;
  if (v.length > 255) return t.v_email_long;
  if (!EMAIL_RE.test(v)) return t.v_email_invalid;
  if (/\.\./.test(v)) return t.v_email_invalid;
  return null;
}

function validatePhone(code: string, value: string, t: PDict): string | null {
  const digits = value.replace(/\D/g, '').replace(/^0+/, '');
  if (!value.trim()) return t.v_phone_required;
  if (!digits) return t.v_phone_invalid;
  const c = findCountry(code);
  const min = c?.min ?? 6;
  const max = c?.max ?? 14;
  if (digits.length < min) return t.v_phone_short(min, c?.label ?? code);
  if (digits.length > max) return t.v_phone_long(max, c?.label ?? code);
  return null;
}

function validateName(value: string, label: string, required: boolean, t: PDict): string | null {
  const v = value.trim();
  if (!v) return required ? t.v_required(label) : null;
  if (v.length < 2) return t.v_min2(label);
  if (v.length > 100) return t.v_max100(label);
  if (/\d/.test(v)) return t.v_no_digits(label);
  return null;
}

function validateCompany(value: string, t: PDict): string | null {
  const v = value.trim();
  if (!v) return null;
  if (v.length > 150) return t.v_company_max;
  return null;
}

function validateCountryCode(code: string, t: PDict): string | null {
  const v = code.trim();
  if (!v || v === '+') return t.v_code_required;
  if (!/^\+\d{1,4}$/.test(v)) return t.v_code_format;
  return null;
}

function validateNotes(value: string, t: PDict): string | null {
  if (value.length > 2000) return t.v_notes_long(value.length);
  return null;
}


const csvList = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
const csvHas = (v: string, item: string) => csvList(v).includes(item);
const csvToggle = (v: string, item: string) => {
  const list = csvList(v);
  return (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]).join(', ');
};

type FieldKey = 'first_name' | 'last_name' | 'company' | 'email' | 'country_code' | 'phone' | 'notes';


type State = {
  first_name: string;
  last_name: string;
  company: string;
  country_code: string;
  phone: string;
  email: string;
  categories: PremiumCategory[];
  devices: string[];
  delivery_preference: string;
  additional_interests: string[];
  consultation_type: string;
  notes: string;
};

const INITIAL: State = {
  first_name: '',
  last_name: '',
  company: '',
  country_code: '+49',
  phone: '',
  email: '',
  categories: [],
  devices: [],
  delivery_preference: '',
  additional_interests: [],
  consultation_type: '',
  notes: '',
};

const LAST_STEP = 4; // ABSCHLUSS

// Wortlaut und Reihenfolge ausschließlich aus dem vom Nutzer gelieferten Serviceposter.
const SERVICE_FACTS = [
  { text: '15+ Jahre Erfahrung', icon: Award },
  { text: 'Europas KI Leader', icon: Sparkles },
  { text: '10 Jahre Geräte-Garantie vor Ort', icon: ShieldCheck },
  { text: 'Ersatzgerät innerhalb 24 Stunden', icon: Clock },
  { text: 'Long Life Laserschüsse Garantie', icon: Infinity },
  { text: 'Kein Aufladen oder Einsenden von Schüssen/Geräten', icon: Package },
  { text: '24/7 Betreuung durch Hotline', icon: Headset },
  { text: 'Flexible Finanzierung auch ohne Anzahlung', icon: Euro },
  { text: 'ALIX Mietkauf mit 0 % Zinsen', icon: Percent },
  { text: 'Schulungswochenende in Berlin', icon: GraduationCap },
  { text: 'ALIX Akademie zur Online-Schule', icon: Laptop },
  { text: 'Original ALIX Lasers Ware', icon: BadgeCheck },
  { text: 'Umfangreiches kostenfreies Media Paket', icon: Megaphone },
  { text: 'Online-Reservierungstool', icon: CalendarCheck },
  { text: 'Online-Anamnesebogen', icon: ClipboardCheck },
  { text: 'Media Paket eigene Webseite', icon: Monitor },
  { text: '5000 Flyer inklusive', icon: Files },
  { text: 'Social-Media-Vorlagen inklusive', icon: Smartphone },
];

const chrome =
  'bg-[linear-gradient(135deg,rgba(255,255,255,0.95),rgba(203,213,225,0.55)_45%,rgba(255,255,255,0.95)_70%,rgba(186,214,232,0.6))]';

const fieldCls =
  'w-full h-12 rounded-xl border !border-slate-200 !bg-white px-4 text-[15px] !text-slate-900 placeholder:!text-slate-500 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset] focus:outline-none focus:ring-2 focus:ring-sky-200/70 focus:border-sky-200 transition';

interface Props {
  publicMode?: boolean;
}

export default function PremiumSalesWizard({ publicMode = true }: Props) {
  const { lang, setLang, t } = usePremiumLang();
  const [step, setStep] = useState(0);
  const [data, setData] = useState<State>(INITIAL);
  const [customCode, setCustomCode] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [override, setOverride] = useState<BeratungFormOverride>({});
  const [layout, setLayout] = useState<BeratungFormLayout>(() => defaultLayout('premium'));
  useEffect(() => { loadBeratungFormOverride('premium').then(setOverride); }, []);
  useEffect(() => { loadBeratungLayoutFor('premium').then(setLayout); }, []);
  const seq = useMemo(() => visibleSequence('premium', layout), [layout]);
  const lastSlot = seq.length;
  const cur = step > 0 && step <= lastSlot ? seq[step - 1] : step === 0 ? 0 : 99;
  const so = (id: number) => layout.steps?.[String(id)] || {};
  const fl = (key: string, fallback: string) => fieldLabel(layout, key, fallback);
  const fp = (key: string, fallback?: string) => fieldPlaceholder(layout, key, fallback);
  const fVisible = (key: string) => isFieldVisible('premium', layout, key);
  const additionalOptions = useMemo(() => resolveOptions(layout, 'additional', DEFAULT_ADDITIONAL), [layout]);
  const deliveryOptions = useMemo(() => resolveOptions(layout, 'delivery', DEFAULT_DELIVERY), [layout]);
  const consultationOptions = useMemo(() => resolveOptions(layout, 'consultation', DEFAULT_CONSULTATION), [layout]);
  const STEP_LABELS = useMemo(
    () => seq.map((id) => layout.steps?.[String(id)]?.title || t.steps[id - 1] || `0${id}`),
    [seq, layout, t],
  );
  const [attempted, setAttempted] = useState<Record<number, boolean>>({});
  /** Profil gemeinsam; Bedarf mit gemeinsamer Auswahl und separater Nachricht. */


  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  const devices = useMemo(() => devicesForCategories(data.categories), [data.categories]);


  const toggleAdditional = (v: string) =>
    setData((d) => ({
      ...d,
      additional_interests: d.additional_interests.includes(v)
        ? d.additional_interests.filter((x) => x !== v)
        : [...d.additional_interests, v],
    }));

  const errors: Record<FieldKey, string | null> = {
    first_name: validateName(data.first_name, t.first_name, false, t),
    last_name: validateName(data.last_name, t.last_name.replace(' *', ''), true, t),
    company: validateCompany(data.company, t),
    email: validateEmail(data.email, t),
    country_code: validateCountryCode(data.country_code, t),
    phone: validatePhone(data.country_code, data.phone, t),
    notes: validateNotes(data.notes, t),
  };

  /** Sofort-Validierung: Fehler sobald das Feld angefasst oder „Weiter“ versucht wurde. */
  const showError = (k: FieldKey) => (touched[k] || attempted[cur] ? errors[k] : null);
  const isValid = (k: FieldKey) => !!touched[k] && !errors[k] && String(data[k] ?? '').trim().length > 0;
  const markTouched = (k: FieldKey) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));
  const update = (k: FieldKey, v: string) => {
    markTouched(k);
    setData((d) => ({ ...d, [k]: v }));
  };

  const step1Ok = (['first_name', 'last_name', 'company', 'email', 'country_code', 'phone'] as FieldKey[]).every(
    (k) => (k === 'company' && !fVisible('company')) || !errors[k],
  );

  function canContinue(): boolean {
    switch (cur) {
      case 1:
        return step1Ok;

      case 2:
        return data.categories.length > 0;
      case 3:
        return !!data.delivery_preference && !!data.consultation_type;
      case 5:
        return !errors.notes;
      case LAST_STEP:
        return data.categories.length > 0 && step1Ok && !!data.delivery_preference && !!data.consultation_type && !errors.notes && (!publicMode || !!captchaToken);
      default:
        return true;
    }
  }

  /** Weiter: erst Unterfrage, dann Schritt. */
  function goNext() {
    if (!canContinue()) { revealStepErrors(); return; }
    setStep((s) => s + 1);
  }

  function goBack() {
    setStep((s) => Math.max(0, s - 1));
  }

  /** Blockierter „Weiter“-Klick: alle Fehler des Schritts sichtbar machen. */
  function revealStepErrors() {
    setAttempted((a) => ({ ...a, [cur]: true }));
    if (cur === 1) {
      setTouched({
        first_name: true,
        last_name: true,
        company: true,
        email: true,
        country_code: true,
        phone: true,
      });
    }
  }


  /** Mehrfachauswahl: jede Karte einzeln an/aus, Reihenfolge stets kanonisch (01–06). */
  function toggleCategory(cat: PremiumCategory) {
    setData((d) => {
      const picked = d.categories.includes(cat) ? d.categories.filter((c) => c !== cat) : [...d.categories, cat];
      return { ...d, categories: PREMIUM_CATEGORIES.map((c) => c.key).filter((k) => picked.includes(k)), devices: [] };
    });
  }

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      const recommended = devices.map((d) => d.name);
      const answerLines = [
        `Quelle: ALIX Premium Beratung`,
        `consultation_category: ${data.categories.join(', ')}`,
        `Lieferzeitraum: ${data.delivery_preference || '—'}`,
        `Beratungsart: ${data.consultation_type || '—'}`,
        `Weitere Interessen: ${data.additional_interests.join(', ') || '—'}`,
        `Empfohlene Systeme: ${recommended.join(', ') || '—'}`,
        `Ausgewählte Systeme: ${data.devices.join(', ') || '—'}`,
        `Firma: ${data.company || '—'}`,
        `Zeitpunkt: ${new Date().toLocaleString('de-DE')}`,
      ].join('\n');
      const mergedNotes = [answerLines, data.notes.trim()].filter(Boolean).join('\n\n').slice(0, 4000);

      const { data: json, error: fnError } = await supabase.functions.invoke('sales-wizard-submit', {
        body: {
          interests: [...data.categories],
          additional_interests: [
            ...data.categories.map((c) => `Kategorie: ${c}`),
            ...data.additional_interests,
            ...data.devices.map((d) => `Gerät: ${d}`),
          ],
          delivery_preference: data.delivery_preference || null,
          first_name: data.first_name,
          last_name: data.last_name,
          company: data.company || null,
          country_code: data.country_code,
          phone: `${data.country_code} ${data.phone.replace(/\D/g, '').replace(/^0+/, '')}`.trim(),
          email: data.email,
          consultation_type: data.consultation_type || null,
          notes: mergedNotes,
          request_contract: 'alix-premium-consultation/1',
          request_purpose: 'requested_consultation',
          request_message: data.notes.trim(),
          consent_data: null,
          consent_contact: null,
          service_rating: 0,
          source: 'ALIX Premium Beratung',
          turnstile_token: captchaToken,
        },
      });
      if (fnError) throw new Error(fnError.message || t.err_submit);
      if (json?.error) throw new Error(json.message || json.error);
      if (json?.ok !== true) throw new Error(t.err_submit);
      setDone(true);
      setStep(lastSlot + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : t.err_unknown);
      // Ein Token ist nur einmal gültig: nach abgelehntem Versand neue Prüfung verlangen.
      setCaptchaToken(null);
      setCaptchaReset((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  }

  const activeWorld =
    PREMIUM_CATEGORIES.find((c) => c.key === data.categories[0])?.world ??
    'from-[#fdfdfc] via-[#f5f6f7] to-[#eceef1]';

  return (
    <div className={cn('min-h-[100dvh] w-full flex flex-col bg-gradient-to-b !text-slate-900', activeWorld)}>
      {/* Header */}
      <header className="px-4 sm:px-6 md:px-10 py-4 sm:py-5 md:py-6 flex items-center justify-between gap-3">
        <a href="https://www.alix-lasers.de" target="_blank" rel="noopener noreferrer" aria-label="ALIX Lasers Webseite">
          <img src={logoAsset.url} alt="ALIX Lasers" className="h-7 sm:h-8 md:h-9 w-auto transition-opacity hover:opacity-80" />
        </a>
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-[10px] md:text-[11px] tracking-[0.3em] md:tracking-[0.35em] !text-slate-500 uppercase text-right whitespace-nowrap">
            {t.brand}
          </span>
          <PremiumLanguageSwitcher lang={lang} onChange={setLang} />
        </div>
      </header>

      {/* Progress */}
      {step > 0 && step <= lastSlot && (
        <div className="px-4 sm:px-6 md:px-10">
          <div className="mx-auto max-w-4xl hidden sm:flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] md:text-[11px] tracking-[0.24em] uppercase">

            {STEP_LABELS.map((label, i) => {
              const n = i + 1;
              const state = n < step ? 'done' : n === step ? 'active' : 'todo';
              return (
                <span key={label} className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'tabular-nums',
                      state === 'active' && 'text-sky-600 font-semibold',
                      state === 'done' && '!text-slate-500',
                      state === 'todo' && 'text-slate-300',
                    )}
                  >
                    {state === 'done' ? <Check className="inline h-3 w-3" /> : `0${n}`}
                  </span>
                  <span
                    className={cn(
                      state === 'active' && 'text-slate-900',
                      state === 'done' && '!text-slate-500',
                      state === 'todo' && 'text-slate-300',
                    )}
                  >
                    {label}
                  </span>
                  {i < STEP_LABELS.length - 1 && <span className="text-slate-200 ml-2">—</span>}
                </span>
              );
            })}
          </div>

          {/* Fortschrittsbalken */}
          <div className="mx-auto max-w-4xl sm:mt-3">
            <div className="flex items-center justify-between gap-3 text-[10px] md:text-[11px] tracking-[0.16em] sm:tracking-[0.2em] uppercase !text-slate-500 mb-1.5">
              <span className="truncate">
                {t.step_of(step, STEP_LABELS.length)} · {STEP_LABELS[step - 1]}
              </span>
              <span className="tabular-nums shrink-0">
                {Math.round((step / STEP_LABELS.length) * 100)} %
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200/70 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-sky-400 transition-[width] duration-500 ease-out"
                style={{ width: `${(step / STEP_LABELS.length) * 100}%` }}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={STEP_LABELS.length}
                aria-valuenow={step}
                aria-label={t.progress_aria}
              />
            </div>

          </div>

          <div className="mx-auto max-w-4xl mt-3 sm:mt-4 h-px bg-gradient-to-r from-transparent via-slate-300/70 to-transparent" />
        </div>
      )}

      <main className="px-4 sm:px-6 md:px-10 pt-6 sm:pt-8 md:pt-12 pb-[calc(7.5rem+env(safe-area-inset-bottom))]">
        <div key={`step-${step}`} className="mx-auto max-w-4xl animate-in fade-in slide-in-from-right-8 duration-500">

          {/* 0 — Intro */}
          {step === 0 && (
            <section className="text-center py-8 sm:py-12 md:py-20 animate-in fade-in duration-700">
              <p className="text-[10px] sm:text-[11px] tracking-[0.3em] sm:tracking-[0.4em] uppercase !text-slate-500">{t.intro_kicker}</p>
              <h1 className="!text-slate-900 mt-4 sm:mt-6 text-3xl sm:text-4xl md:text-6xl font-light tracking-tight leading-[1.1] text-balance">
                {t.intro_title}
              </h1>
              <p className="mt-4 sm:mt-6 max-w-xl mx-auto text-slate-500 text-[15px] sm:text-base md:text-lg font-light text-pretty">
                {t.intro_lead}
              </p>
              <button
                onClick={() => setStep(1)}
                className="mt-8 sm:mt-10 inline-flex w-full sm:w-auto justify-center items-center gap-3 h-14 px-8 sm:px-10 rounded-full bg-slate-900 text-white text-sm tracking-[0.2em] uppercase shadow-[0_25px_60px_-25px_rgba(15,23,42,0.6)] hover:bg-slate-800 transition"
              >
                {t.intro_cta} <ArrowRight className="h-4 w-4" />
              </button>
              <ul lang="de" className="mt-8 sm:mt-10 grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6" data-testid="premium-service-facts">
                {SERVICE_FACTS.map(({ text, icon: Icon }, index) => (
                  <li
                    key={text}
                    className={cn(
                      'min-w-0 flex flex-col items-center justify-center gap-2 rounded-[2rem] border px-2 py-5 shadow-[0_4px_18px_-12px_rgba(15,23,42,0.2)]',
                      index < 2
                        ? 'border-sky-200 bg-gradient-to-b from-sky-100/80 to-white font-semibold'
                        : index >= 12
                          ? 'border-rose-100 bg-gradient-to-b from-rose-50 to-white font-medium'
                          : 'border-sky-100 bg-gradient-to-b from-sky-50 to-white font-medium',
                    )}
                  >
                    <Icon aria-hidden="true" className={cn('shrink-0 !text-slate-700', index < 2 ? 'h-7 w-7' : 'h-6 w-6')} strokeWidth={1.5} />
                    <span className={cn('w-full min-w-0 hyphens-auto break-words leading-relaxed !text-slate-800', index < 2 ? 'text-sm sm:text-[15px]' : 'text-[13px]')}>
                      {text === 'Schulungswochenende in Berlin' ? <>Schulungs<wbr />wochenende in Berlin</> : text}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 1 — Profil */}
          {cur === 1 && (
            <Chapter title={so(1).title || t.c1_title} sub={so(1).sub ?? t.c1_sub}>
              <div className="space-y-4 sm:space-y-5">

                <div className="grid grid-cols-2 min-w-0 gap-3 sm:gap-5">
                <Labeled label={fl('first_name', t.first_name)} error={showError('first_name')} valid={isValid('first_name')}>
                  <input
                    className={cn(fieldCls, showError('first_name') && '!border-red-300 focus:!ring-red-200')}
                    value={data.first_name}
                    maxLength={100}
                    aria-invalid={!!showError('first_name')}
                    onBlur={() => markTouched('first_name')}
                    onChange={(e) => update('first_name', e.target.value)}
                  />
                </Labeled>
                <Labeled label={fl('last_name', t.last_name)} error={showError('last_name')} valid={isValid('last_name')}>
                  <input
                    className={cn(fieldCls, showError('last_name') && '!border-red-300 focus:!ring-red-200')}
                    value={data.last_name}
                    maxLength={100}
                    aria-invalid={!!showError('last_name')}
                    onBlur={() => markTouched('last_name')}
                    onChange={(e) => update('last_name', e.target.value)}
                  />
                </Labeled>
                </div>
                {fVisible('company') && (
                <Labeled label={fl('company', t.company)} error={showError('company')} valid={isValid('company')}>
                  <input
                    className={cn(fieldCls, showError('company') && '!border-red-300 focus:!ring-red-200')}
                    value={data.company}
                    maxLength={150}
                    placeholder={fp('company')}
                    aria-invalid={!!showError('company')}
                    onBlur={() => markTouched('company')}
                    onChange={(e) => update('company', e.target.value)}
                  />
                </Labeled>
                )}

                <Labeled label={fl('email', t.email)} error={showError('email')} valid={isValid('email')}>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    maxLength={255}
                    placeholder={fp('email', t.email_ph)}
                    className={cn(fieldCls, showError('email') && '!border-red-300 focus:!ring-red-200')}
                    value={data.email}
                    aria-invalid={!!showError('email')}
                    onBlur={() => markTouched('email')}
                    onChange={(e) => update('email', e.target.value)}
                  />
                </Labeled>
                <Labeled
                  label={fl('phone', t.phone)}

                  error={showError('country_code') ?? showError('phone')}
                  valid={isValid('phone') && !errors.country_code}
                >
                  <div className="flex min-w-0 flex-wrap gap-2">

                    <select
                      value={customCode ? CUSTOM_CODE : data.country_code}
                      onChange={(e) => {
                        if (e.target.value === CUSTOM_CODE) {
                          setCustomCode(true);
                          setData({ ...data, country_code: '+' });
                        } else {
                          setCustomCode(false);
                          setData({ ...data, country_code: e.target.value });
                        }
                      }}
                      className={cn(fieldCls, 'w-full min-w-0 sm:w-auto sm:min-w-[280px] sm:max-w-[360px] shrink-0 pl-3 pr-8 text-[13px] sm:text-sm')}
                      aria-label={t.country_code_aria}
                    >
                      <option value={CUSTOM_CODE}>{t.code_other}</option>
                      <optgroup label={t.group_europe}>
                        {EU_CODES.map((c) => (
                          <option key={`eu-${c.label}`} value={c.code}>
                            {c.flag} {c.code} · {c.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label={t.group_world}>
                        {WORLD_CODES.map((c) => (
                          <option key={`w-${c.label}`} value={c.code}>
                            {c.flag} {c.code} · {c.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    {customCode && (
                      <input
                        inputMode="tel"
                        maxLength={6}
                        placeholder="+000"
                        aria-label={t.code_custom_aria}
                        aria-invalid={!!showError('country_code')}
                        className={cn(
                          fieldCls,
                          'w-[96px] shrink-0',
                          showError('country_code') && '!border-red-300 focus:!ring-red-200',
                        )}
                        value={data.country_code}
                        onBlur={() => markTouched('country_code')}
                        onChange={(e) => {
                          const v = e.target.value.replace(/[^\d+]/g, '');
                          update('country_code', v.startsWith('+') ? v : `+${v.replace(/\+/g, '')}`);
                        }}
                      />
                    )}
                    <input
                      inputMode="tel"
                      autoComplete="tel"
                      maxLength={20}
                      placeholder={fp('phone', t.phone_ph)}
                      aria-invalid={!!showError('phone')}
                      className={cn(fieldCls, 'w-full min-w-0 flex-1 basis-full sm:w-auto sm:basis-0 sm:min-w-[140px]', showError('phone') && '!border-red-300 focus:!ring-red-200')}
                      value={data.phone}
                      onBlur={() => markTouched('phone')}
                      onChange={(e) => update('phone', e.target.value.replace(/[^\d\s+()/-]/g, ''))}
                    />

                  </div>
                  <p className="text-[11px] !text-slate-400">
                    {customCode
                      ? t.hint_custom_code
                      : `${findCountry(data.country_code)?.label ?? ''} — ${t.hint_no_leading_zero}`}
                  </p>
                </Labeled>
              </div>

            </Chapter>
          )}

          {/* 2 — Anwendung */}
          {cur === 2 && (
            <Chapter
              title={so(2).title || t.c2_title}
              sub={so(2).sub ?? t.c2_sub}
            >
              <div className="relative">
                <div
                  className="grid grid-cols-2 min-w-0 gap-3 sm:gap-5"
                >
                  {PREMIUM_CATEGORIES.map((c) => {
                    const active = data.categories.includes(c.key);
                    return (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => toggleCategory(c.key)}
                        aria-pressed={active}
                        className={cn(
                          'group relative min-w-0 text-left rounded-[26px] p-[1px] transition-transform duration-500 hover:-translate-y-[3px]',
                          chrome,
                          active && 'ring-2 ring-sky-500 ring-offset-2 ring-offset-white',
                        )}
                      >
                        <div className="relative flex h-full flex-col overflow-hidden rounded-[25px] !bg-white shadow-[0_30px_80px_-40px_rgba(15,23,42,0.35)]">
                          <div className="relative aspect-[16/10] max-h-32 sm:max-h-36 overflow-hidden">
                            {c.img ? <img
                              src={c.img}
                              alt={c.key}
                              loading="lazy"
                              width={1024}
                              height={768}
                              className="absolute inset-0 h-full w-full object-cover transition-transform duration-[900ms] group-hover:scale-[1.05]"
                            /> : <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-white via-slate-100 to-slate-200 px-3 pt-5 text-center"><span className="text-sm sm:text-xl font-light tracking-wide !text-slate-700">{c.key === 'Alix Beauty Geräte' ? 'ALIX Beauty' : 'Luxme Germany'}</span></div>}
                            <div className="absolute inset-0 bg-gradient-to-t from-white/85 via-white/10 to-transparent" />
                            <span className="absolute top-3 left-4 text-[10px] tracking-[0.3em] text-slate-500">{c.no}</span>
                            <span
                              aria-hidden
                              data-testid={`category-check-${c.no}`}
                              className={cn(
                                'absolute top-2 right-2 z-10 flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full border transition-all duration-200',
                                active ? 'border-sky-500 bg-sky-500 text-white shadow-md' : 'border-slate-300 bg-white/80 text-transparent',
                              )}
                            >
                              <Check className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={3} />
                            </span>
                            <span
                              aria-hidden
                              className="pointer-events-none absolute -inset-x-1 top-0 h-full opacity-0 group-hover:opacity-100 transition-opacity duration-500 bg-[linear-gradient(115deg,transparent_35%,rgba(255,255,255,0.7)_50%,transparent_65%)]"
                            />
                          </div>
                          <div className="min-w-0 px-2.5 sm:px-4 pb-4 pt-2.5">
                            <h3 className="!text-slate-900 text-[13px] sm:text-base font-light tracking-tight uppercase text-balance break-words">{tv(t.categories, c.key)}</h3>
                            <p className="mt-1 text-[12px] leading-snug text-slate-500 font-light break-words">{t.category_desc[c.key] ?? c.desc}</p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

              </div>

            </Chapter>
          )}

          {/* 3 — Bedarf */}
          {cur === 3 && (
            <Chapter title={so(3).title || t.c3_title} sub={so(3).sub ?? t.c3_sub(data.categories.map((c) => tv(t.categories, c)).join(' · '))}>
              <div className="animate-in fade-in slide-in-from-right-8 duration-500">
                  <div className="space-y-6 divide-y divide-slate-200 [&>div+div]:pt-6">
                  <Group
                    label={t.g_delivery}
                    valid={!!data.delivery_preference}
                    error={attempted[3] && !data.delivery_preference ? t.g_delivery_err : null}
                  >
                    <div className="grid grid-cols-2 min-w-0 gap-2 sm:gap-3">
                      {deliveryOptions.map((d) => (
                        <Pill key={d} active={csvHas(data.delivery_preference, d)} onClick={() => setData((current) => ({ ...current, delivery_preference: csvToggle(current.delivery_preference, d) }))}>
                          {tv(t.delivery, d)}
                        </Pill>
                      ))}
                    </div>
                  </Group>
                  <Group
                    label={t.g_consultation}
                    valid={!!data.consultation_type}
                    error={attempted[3] && !data.consultation_type ? t.g_consultation_err : null}
                  >
                    <div className="grid grid-cols-2 min-w-0 gap-2 sm:gap-3">
                      {consultationOptions.map((c) => (
                        <Pill key={c} active={csvHas(data.consultation_type, c)} onClick={() => setData((current) => ({ ...current, consultation_type: csvToggle(current.consultation_type, c) }))}>
                          {tv(t.consultation, c)}
                        </Pill>
                      ))}
                    </div>
                  </Group>
                  <Group label={t.g_additional}>
                    <div className="grid grid-cols-2 min-w-0 gap-2 sm:gap-3">
                      {additionalOptions.map((a) => (
                        <Pill key={a} active={data.additional_interests.includes(a)} onClick={() => toggleAdditional(a)}>
                          {tv(t.additional, a)}
                        </Pill>
                      ))}
                    </div>
                  </Group>
                  </div>
              </div>

            </Chapter>
          )}

          {/* 5 — Eigene Nachricht, vor Abschluss */}
          {cur === 5 && (
            <Chapter title={so(5).title || t.notes_title} sub={so(5).sub ?? t.g_notes}>

                  <Group label={t.g_notes} error={showError('notes')}>
                    <textarea
                      rows={5}
                      value={data.notes}
                      maxLength={2000}
                      aria-invalid={!!showError('notes')}
                      onBlur={() => markTouched('notes')}
                      onChange={(e) => update('notes', e.target.value)}
                      className={cn(fieldCls, 'h-auto py-3 resize-none', showError('notes') && '!border-red-300 focus:!ring-red-200')}
                    />
                    <p className={cn('mt-1 text-[11px] text-right', data.notes.length > 2000 ? '!text-red-500' : '!text-slate-400')}>
                      {data.notes.length}/2000
                    </p>
                  </Group>

            </Chapter>
          )}

          {/* 4 — Abschluss */}
          {cur === LAST_STEP && (
            <Chapter title={so(4).title || t.c4_title} sub={so(4).sub ?? t.c4_sub}>
              <div className="space-y-4 max-w-2xl">
                <div className="rounded-2xl border !border-slate-200 !bg-white p-4 sm:p-5">
                  <p className="text-sm !text-slate-600 font-light leading-relaxed">{t.privacy_info}</p>
                  <a href="https://alix-lasers.de/datenschutz" target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-sm text-sky-700 underline underline-offset-4">{t.privacy_link}</a>
                </div>
                {publicMode && (
                  <PremiumTurnstile
                    lang={lang}
                    resetSignal={captchaReset}
                    onToken={setCaptchaToken}
                    phoneHref="tel:+493057712745"
                    phoneLabel="+49 30 577 127 45"
                  />
                )}
                {attempted[cur] && publicMode && !captchaToken && (
                  <p role="alert" className="text-[12px] !text-red-500 font-light">
                    {t.captcha_required}
                  </p>
                )}

                {error && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-sm text-rose-700">{error}</div>
                )}
              </div>
            </Chapter>
          )}

          {/* 6 — Danke */}
          {step > lastSlot && done && (
            <section className="text-center py-16 md:py-24 animate-in fade-in duration-700">
              <div className="mx-auto h-16 w-16 rounded-full border border-slate-200 bg-white flex items-center justify-center shadow-[0_25px_60px_-35px_rgba(15,23,42,0.5)]">
                <Check className="h-7 w-7 text-slate-800" />
              </div>
              <h2 className="!text-slate-900 mt-8 text-3xl md:text-5xl font-light tracking-tight">{override.thanks_title || t.done_title}</h2>
              <p className="mt-5 text-slate-500 font-light">
                {override.thanks_text || t.done_text}
              </p>
              <p className="mt-2 text-sm !text-slate-500 font-light">
                {override.thanks_hint || t.done_hint}
              </p>
              <div className="mx-auto mt-8 max-w-2xl rounded-[26px] border border-slate-200 bg-white/80 p-5 sm:p-7 text-left shadow-[0_25px_60px_-35px_rgba(15,23,42,0.3)]">
                <h3 className="text-base !text-slate-900 font-light">{t.contact_title}</h3>
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm !text-slate-600">
                  <div>
                    <p className="mb-2 text-[11px] uppercase tracking-widest !text-slate-500">{t.contact_address}</p>
                    <address className="not-italic leading-relaxed">Alix Lasers GmbH<br />Zeppelinstraße 3<br />12529 Schönefeld-Waltersdorf<br />{t.contact_country}</address>
                  </div>
                  <div className="min-w-0">
                    <p className="mb-2 text-[11px] uppercase tracking-widest !text-slate-500">{t.contact_phone}</p>
                    <a href="tel:+493057712745" className="inline-block !text-slate-900 underline underline-offset-4">+49 30 577 127 45</a>
                    <a href="https://wa.me/491711651000" target="_blank" rel="noopener noreferrer" aria-label={`${t.contact_whatsapp}: +49 171 165 1000`} className="mt-4 flex items-center gap-3 rounded-2xl bg-[#128C7E] px-4 py-3 text-white transition hover:bg-[#075E54]">
                      <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className="h-6 w-6 shrink-0 fill-current"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" /></svg>
                      <span className="min-w-0"><span className="block text-sm">{t.contact_whatsapp}</span><span className="block mt-1 text-xs">+49 171 165 1000</span></span>
                    </a>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      {/* Sticky Navigation */}
      {step > 0 && step <= lastSlot && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-white/70 bg-white/80 backdrop-blur-xl">
          <div className="mx-auto max-w-4xl px-4 sm:px-6 md:px-10 py-3 sm:py-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-[calc(1rem+env(safe-area-inset-bottom))] flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={goBack}
              disabled={submitting}
              className="h-13 min-h-[52px] px-4 sm:px-6 rounded-full border border-slate-200 bg-white !text-slate-600 text-[11px] sm:text-[12px] tracking-[0.16em] sm:tracking-[0.2em] uppercase whitespace-nowrap hover:text-slate-900 transition disabled:opacity-40"
            >
              <ArrowLeft className="inline h-4 w-4 sm:mr-2" /> <span className="hidden sm:inline">{t.back}</span>
            </button>
            <div className="flex-1" />
            {step < lastSlot ? (
              <button
                type="button"
                onClick={goNext}
                aria-disabled={!canContinue()}
                disabled={submitting}
                className={cn(
                  'h-13 min-h-[52px] flex-1 sm:flex-none px-6 sm:px-8 rounded-full text-white text-[11px] sm:text-[12px] tracking-[0.16em] sm:tracking-[0.2em] uppercase whitespace-nowrap transition',
                  canContinue()
                    ? 'bg-slate-900 shadow-[0_20px_45px_-25px_rgba(15,23,42,0.8)] hover:bg-slate-800'
                    : 'bg-slate-300',
                )}
              >
                {t.next} <ArrowRight className="inline h-4 w-4 ml-2" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => (canContinue() ? submit() : revealStepErrors())}
                aria-disabled={!canContinue()}
                disabled={submitting}
                className={cn(
                  'h-13 min-h-[52px] flex-1 sm:flex-none px-6 sm:px-8 rounded-full text-white text-[11px] sm:text-[12px] tracking-[0.16em] sm:tracking-[0.2em] uppercase whitespace-nowrap transition',
                  canContinue()
                    ? 'bg-slate-900 shadow-[0_20px_45px_-25px_rgba(15,23,42,0.8)] hover:bg-slate-800'
                    : 'bg-slate-300',
                )}
              >


                {submitting ? <Loader2 className="inline h-4 w-4 mr-2 animate-spin" /> : <Send className="inline h-4 w-4 mr-2" />}
                {t.send}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Chapter({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="animate-in fade-in slide-in-from-bottom-2 duration-500">
      <h2 className="!text-slate-900 text-lg sm:text-xl md:text-2xl font-light tracking-tight uppercase text-balance">{title}</h2>
      {sub && <p className="mt-1.5 sm:mt-2 !text-slate-500 font-light max-w-2xl text-[13px] sm:text-sm text-pretty">{sub}</p>}
      <div className="mt-4 sm:mt-6 md:mt-8">{children}</div>
    </section>
  );
}

function Group({
  label,
  error,
  valid,
  children,
}: {
  label: string;
  error?: string | null;
  valid?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="flex items-center gap-2 text-[10px] sm:text-[11px] tracking-[0.22em] sm:tracking-[0.28em] uppercase !text-slate-500 mb-3 sm:mb-4">
        {label}
        {valid && !error && (
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white">
            <Check className="h-2.5 w-2.5" />
          </span>
        )}
      </p>

      {children}
      {error && (
        <p role="alert" aria-live="polite" className="mt-2 text-[12px] !text-red-500 font-light">
          {error}
        </p>
      )}
    </div>
  );
}


function Labeled({
  label,
  error,
  valid,
  hint,
  children,
}: {
  label: string;
  error?: string | null;
  valid?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <label className="flex items-center gap-2 text-[11px] tracking-[0.24em] uppercase !text-slate-500">
        {label}
        {valid && !error && (
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white">
            <Check className="h-2.5 w-2.5" />
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p role="alert" aria-live="polite" className="text-[12px] !text-red-500 font-light">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11px] !text-slate-400 font-light">{hint}</p>
      ) : null}
    </div>
  );
}


function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'relative min-h-[56px] min-w-0 w-full rounded-2xl border py-3 pl-8 pr-2 sm:pl-12 sm:pr-5 text-left text-[13px] sm:text-sm break-words font-light transition',
        active
          ? '!border-emerald-400 !bg-white !text-slate-900 shadow-[0_18px_45px_-30px_rgba(15,23,42,0.6)]'
          : '!border-slate-200 !bg-white/80 !text-slate-700 hover:!border-slate-300',
      )}
    >
      {active && (
        <span className="absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 flex h-4 w-4 sm:h-6 sm:w-6 items-center justify-center rounded-full bg-emerald-500 text-white shadow-[0_6px_16px_-6px_rgba(16,185,129,0.9)] animate-in zoom-in duration-200">
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      )}
      {children}
    </button>

  );
}
