import { useCallback, useEffect, useRef, useState } from 'react';
import { TURNSTILE_SITE_KEY } from '@/components/Turnstile';

/**
 * Sicherheitsprüfung nur für die ALIX Premium-Beratung.
 * Fail-closed: ohne gültigen Token kein Versand; der Server prüft den Token zusätzlich.
 * Login, Standard- und Mietformular nutzen weiterhin die unveränderte Turnstile-Komponente.
 */

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const SCRIPT_TIMEOUT_MS = 10_000;
/** Automatische Wiederholungen je Anzeige; danach nur noch auf ausdrücklichen Klick. */
export const MAX_AUTO_RETRIES = 2;

type Lang = 'de' | 'en' | 'es' | 'ru';
export type TurnstileFailure = 'script' | 'hostname' | 'config' | 'unsupported' | 'challenge';

const TEXT: Record<Lang, {
  loading: string; retry: string; code: string; contact: string;
  failure: Record<TurnstileFailure, string>;
}> = {
  de: {
    loading: 'Sicherheitsprüfung wird geladen …',
    retry: 'Sicherheitsprüfung erneut versuchen',
    code: 'Fehlercode',
    contact: 'Alternativ erreichen Sie uns telefonisch:',
    failure: {
      script: 'Die Sicherheitsprüfung konnte nicht geladen werden. Bitte prüfen Sie Ihre Internetverbindung oder einen Werbe-/Skriptblocker.',
      hostname: 'Die Sicherheitsprüfung ist für diese Internetadresse noch nicht freigeschaltet. Ihre Anfrage kann hier derzeit nicht gesendet werden.',
      config: 'Die Sicherheitsprüfung ist derzeit nicht korrekt eingerichtet. Ihre Anfrage kann im Moment nicht gesendet werden.',
      unsupported: 'Ihr Browser unterstützt die Sicherheitsprüfung nicht. Bitte verwenden Sie einen aktuellen Browser.',
      challenge: 'Die Sicherheitsprüfung konnte nicht abgeschlossen werden. Bitte versuchen Sie es erneut.',
    },
  },
  en: {
    loading: 'Loading security check …',
    retry: 'Retry security check',
    code: 'Error code',
    contact: 'Alternatively, you can reach us by phone:',
    failure: {
      script: 'The security check could not be loaded. Please check your internet connection or any ad/script blocker.',
      hostname: 'The security check has not been enabled for this web address yet. Your request cannot be sent from here at the moment.',
      config: 'The security check is currently not set up correctly. Your request cannot be sent at the moment.',
      unsupported: 'Your browser does not support the security check. Please use an up-to-date browser.',
      challenge: 'The security check could not be completed. Please try again.',
    },
  },
  es: {
    loading: 'Cargando la verificación de seguridad …',
    retry: 'Reintentar la verificación de seguridad',
    code: 'Código de error',
    contact: 'Como alternativa, puede llamarnos por teléfono:',
    failure: {
      script: 'No se pudo cargar la verificación de seguridad. Compruebe su conexión a internet o un bloqueador de anuncios/scripts.',
      hostname: 'La verificación de seguridad aún no está habilitada para esta dirección web. Su solicitud no puede enviarse desde aquí por ahora.',
      config: 'La verificación de seguridad no está configurada correctamente en este momento. Su solicitud no puede enviarse ahora.',
      unsupported: 'Su navegador no admite la verificación de seguridad. Utilice un navegador actualizado.',
      challenge: 'No se pudo completar la verificación de seguridad. Inténtelo de nuevo.',
    },
  },
  ru: {
    loading: 'Загрузка проверки безопасности …',
    retry: 'Повторить проверку безопасности',
    code: 'Код ошибки',
    contact: 'Вы также можете связаться с нами по телефону:',
    failure: {
      script: 'Не удалось загрузить проверку безопасности. Проверьте подключение к интернету или блокировщик рекламы/скриптов.',
      hostname: 'Проверка безопасности ещё не включена для этого адреса. Отправить запрос отсюда сейчас невозможно.',
      config: 'Проверка безопасности сейчас настроена неверно. Отправить запрос в данный момент невозможно.',
      unsupported: 'Ваш браузер не поддерживает проверку безопасности. Используйте актуальный браузер.',
      challenge: 'Не удалось завершить проверку безопасности. Попробуйте ещё раз.',
    },
  },
};

/** Ordnet Cloudflare-Fehlercodes einer verständlichen Ursache zu (Cloudflare-Doku „Client-side errors“). */
export function classifyTurnstileError(code: string): TurnstileFailure {
  if (code === 'script') return 'script';
  if (code === 'unsupported') return 'unsupported';
  if (code === '110200') return 'hostname';
  // 100xxx Initialisierung, 110xxx Sitekey/Parameter, 400xxx ungültige Konfiguration
  if (/^(100|110|400)/.test(code)) return 'config';
  return 'challenge';
}

/** Nur vorübergehende Prüf-Fehler werden automatisch wiederholt; Einrichtungsfehler nie. */
export function isRetryableTurnstileError(code: string): boolean {
  return classifyTurnstileError(code) === 'challenge';
}

let scriptPromise: Promise<void> | null = null;
/** Lädt das Cloudflare-Skript; schlägt bei Ladefehler oder Zeitüberschreitung fehl und erlaubt danach einen neuen Versuch. */
export function loadTurnstileScript(timeoutMs = SCRIPT_TIMEOUT_MS): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.dataset.premiumTurnstile = 'true';
    let poll: number | null = null;
    const fail = () => {
      window.clearTimeout(timer);
      if (poll !== null) window.clearInterval(poll);
      script.remove();
      scriptPromise = null;
      reject(new Error('turnstile_script_unavailable'));
    };
    const timer = window.setTimeout(fail, timeoutMs);
    script.onerror = fail;
    script.onload = () => {
      // Die Schnittstelle steht nach dem Laden meist sofort bereit; sonst kurz und begrenzt warten.
      const done = () => {
        if (!window.turnstile) return false;
        window.clearTimeout(timer);
        if (poll !== null) window.clearInterval(poll);
        resolve();
        return true;
      };
      if (!done()) poll = window.setInterval(done, 50);
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}
/** Nur für Tests. */
export function __resetTurnstileScriptForTests() { scriptPromise = null; }

interface Props {
  lang: Lang;
  /** Gültiger Token oder null (Fehler, Ablauf, Zurücksetzen). */
  onToken: (token: string | null) => void;
  /** Bei jeder Änderung wird die Prüfung neu gestartet (z. B. nach abgelehntem Versand, Token ist einmalig). */
  resetSignal?: number;
  phoneHref?: string;
  phoneLabel?: string;
}

type Status = 'loading' | 'ready' | 'solved' | 'error';

export default function PremiumTurnstile({ lang, onToken, resetSignal = 0, phoneHref, phoneLabel }: Props) {
  const t = TEXT[lang] ?? TEXT.de;
  const host = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const autoRetries = useRef(0);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [status, setStatus] = useState<Status>('loading');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const removeWidget = useCallback(() => {
    if (widgetId.current && window.turnstile) {
      try { window.turnstile.remove(widgetId.current); } catch { /* bereits entfernt */ }
    }
    widgetId.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setErrorCode(null);
    onTokenRef.current(null);

    const fail = (code: string) => {
      if (cancelled) return;
      onTokenRef.current(null);
      if (isRetryableTurnstileError(code) && autoRetries.current < MAX_AUTO_RETRIES && widgetId.current && window.turnstile) {
        autoRetries.current += 1;
        try { window.turnstile.reset(widgetId.current); return; } catch { /* unten als Fehler anzeigen */ }
      }
      console.warn('[ALIX Premium] Sicherheitsprüfung fehlgeschlagen, Code:', code, 'Adresse:', window.location.hostname);
      removeWidget();
      setErrorCode(code);
      setStatus('error');
    };

    loadTurnstileScript().then(() => {
      if (cancelled || !host.current || !window.turnstile) return;
      try {
        widgetId.current = window.turnstile.render(host.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: 'light',
          language: lang,
          action: 'premium_consultation',
          retry: 'never',
          'refresh-expired': 'auto',
          callback: (token: string) => { if (!cancelled) { autoRetries.current = 0; setStatus('solved'); onTokenRef.current(token); } },
          'expired-callback': () => { if (!cancelled) { setStatus('ready'); onTokenRef.current(null); } },
          'timeout-callback': () => { if (!cancelled) { setStatus('ready'); onTokenRef.current(null); } },
          'unsupported-callback': () => fail('unsupported'),
          // true = Fehler wurde hier behandelt (Cloudflare-Doku), Code wird angezeigt statt verworfen.
          'error-callback': (code?: unknown) => { fail(String(code ?? 'unknown')); return true; },
        });
        setStatus('ready');
      } catch {
        fail('100000');
      }
    }).catch(() => fail('script'));

    return () => { cancelled = true; removeWidget(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, resetSignal, lang]);

  const kind = errorCode ? classifyTurnstileError(errorCode) : null;

  return (
    <div className="space-y-3" data-turnstile-status={status}>
      <div ref={host} className="flex justify-center min-h-[65px]" />
      {status === 'loading' && (
        <p role="status" className="text-center text-[12px] font-light !text-slate-500">{t.loading}</p>
      )}
      {status === 'error' && kind && (
        <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-left text-sm !text-amber-900">
          <p>{t.failure[kind]}</p>
          <p className="mt-1 text-[11px] !text-amber-800/80">{t.code}: {errorCode}</p>
          <button
            type="button"
            onClick={() => { autoRetries.current = 0; setAttempt((n) => n + 1); }}
            className="mt-3 inline-flex min-h-[40px] items-center rounded-full border border-amber-300 bg-white px-4 text-[13px] font-medium !text-amber-900 transition hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-300"
          >
            {t.retry}
          </button>
          {phoneHref && phoneLabel && (
            <p className="mt-3 text-[13px]">
              {t.contact}{' '}
              <a href={phoneHref} className="font-medium underline underline-offset-4 !text-amber-900">{phoneLabel}</a>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
