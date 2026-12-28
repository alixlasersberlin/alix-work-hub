import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import "./styles/theme-neo.css";
import { bootUiTemplate } from "./hooks/useUiTemplate";
import { bootInfinityTheme } from "./hooks/useInfinityTheme";
import { bootA11yPrefs } from "./hooks/useA11yPrefs";
import { bootAIBackground } from "./hooks/useAIBackground";
import { bootPageFade } from "./hooks/usePageFade";
import { bootTheme } from "./hooks/useTheme";
import { installQueryProbe } from "./lib/perf/queryProbe";

// Performance-Messung so früh wie möglich aktivieren, damit auch die
// ersten Abfragen beim App-Start im Performance Center auftauchen.
installQueryProbe();

bootTheme();
bootUiTemplate();
bootInfinityTheme();
bootA11yPrefs();
bootAIBackground();
bootPageFade();

// ticket.alix-operation.de → dedizierte Buchungs-/Ticket-Domain.
// Die Adresse im Browser bleibt ticket.alix-operation.de; wir mappen nur intern
// den Root-Pfad auf /book, damit die Buchungsseite gerendert wird.
if (typeof window !== 'undefined' && window.location.hostname === 'ticket.alix-operation.de') {
  if (window.location.pathname === '/' || window.location.pathname === '') {
    window.history.replaceState(null, '', '/book' + window.location.search + window.location.hash);
  }
}

// app.alixwork.de: Ohne aktive Supabase-Session direkt auf /alix-control (Login),
// sonst auf den Startbildschirm (/home). /esc/kalender bleibt als Direktlink bestehen.
if (typeof window !== 'undefined' && window.location.hostname === 'app.alixwork.de') {
  const p = window.location.pathname;
  const isRoot = p === '/' || p === '';
  const isLoginAlias = p === '/alix-control' || p === '/alix-secure' || p === '/alix-enterprise';
  if (isRoot) {
    let hasSession = false;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (k.startsWith('sb-') && k.endsWith('-auth-token')) {
          const v = localStorage.getItem(k);
          if (v && v.length > 20) { hasSession = true; break; }
        }
      }
    } catch { /* Storage evtl. blockiert */ }
    const target = hasSession ? '/home' : '/alix-control';
    window.history.replaceState(null, '', target + window.location.search + window.location.hash);
  } else if (!isLoginAlias) {
    // ProtectedRoute leitet unauth. Nutzer selbst auf /alix-control – hier nichts weiter tun.
  }
}


// Native (Capacitor) Shell-Init – nur wenn App in iOS/Android-Wrapper läuft.
(async () => {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return;
    const [{ StatusBar, Style }, { SplashScreen }] = await Promise.all([
      import('@capacitor/status-bar'),
      import('@capacitor/splash-screen'),
    ]);
    await StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    await StatusBar.setBackgroundColor({ color: '#0F172A' }).catch(() => {});
    await SplashScreen.hide().catch(() => {});
    // Start-Route in nativer Shell auf Kalender fixieren
    if (location.pathname === '/' || location.pathname === '') {
      history.replaceState(null, '', '/m/kalender');
    }
  } catch {
    /* Capacitor nicht verfügbar */
  }
})();



// Workaround for React bug with browser translation extensions (Google Translate, etc.)
// See: https://github.com/facebook/react/issues/11538
if (typeof Node === "function" && Node.prototype) {
  const originalRemoveChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(child: T): T {
    if (child.parentNode !== this) {
      if (typeof console !== "undefined") {
        console.warn("Cannot remove a child from a different parent", child, this);
      }
      return child;
    }
    return originalRemoveChild.apply(this, [child]) as T;
  } as typeof Node.prototype.removeChild;

  const originalInsertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(newNode: T, referenceNode: Node | null): T {
    if (referenceNode && referenceNode.parentNode !== this) {
      if (typeof console !== "undefined") {
        console.warn("Cannot insert before a reference node from a different parent", referenceNode, this);
      }
      return newNode;
    }
    return originalInsertBefore.apply(this, [newNode, referenceNode]) as T;
  } as typeof Node.prototype.insertBefore;
}

// Fehlgeschlagene Hintergrund-Aufrufe von Edge Functions (z. B. 502 Bad Gateway)
// dürfen nie die ganze Seite leeren – nur protokollieren.
if (typeof window !== "undefined") {
  window.addEventListener("unhandledrejection", (event) => {
    const r: any = event.reason;
    const name = r?.name || "";
    const msg = String(r?.message || r || "");
    if (
      name === "FunctionsHttpError" || name === "FunctionsFetchError" || name === "FunctionsRelayError" ||
      /Edge function returned/i.test(msg)
    ) {
      event.preventDefault();
      console.warn("Edge-Function-Aufruf fehlgeschlagen (abgefangen):", msg);
    }
  });
}

createRoot(document.getElementById("root")!).render(<App />);
