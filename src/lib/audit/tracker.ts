import { supabase } from "@/integrations/supabase/client";
import { collectDeviceInfo } from "./deviceId";

type Action = {
  ts?: string;
  module: string;
  action: string;
  object_type?: string | null;
  object_id?: string | null;
  duration_ms?: number | null;
  path?: string | null;
  meta?: Record<string, unknown>;
};

class AuditTracker {
  private sessionId: string | null = null;
  private queue: Action[] = [];
  private flushTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private counters = { clicks: 0, scrolls: 0, keystrokes: 0 };
  private lastActivity = Date.now();
  private lastHeartbeat = Date.now();
  private started = false;
  private failureCount = 0;
  private pauseUntil = 0;
  private disabled = false;
  private accessToken: string | null = null;

  /** Audit darf die App nie stören: bei Infrastrukturfehlern komplett abschalten. */
  private isFatal(e: unknown) {
    const msg = String((e as any)?.message ?? e ?? "");
    // Nur echte Infrastrukturfehler abschalten – kurze Netzaussetzer nicht.
    return msg.includes("503") || msg.includes("LOAD_FUNCTION_METADATA_ERROR");
  }



  /**
   * Liefert ein gültiges Access-Token; erneuert es, wenn es abgelaufen ist oder
   * in den nächsten 60 Sekunden abläuft (sonst antwortet die Edge Function 401).
   */
  private async ensureToken(): Promise<string | null> {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return null;
      const expiresAt = (session.expires_at ?? 0) * 1000;
      if (expiresAt && expiresAt - Date.now() < 60_000) {
        const { data } = await supabase.auth.refreshSession();
        const refreshed = data.session?.access_token ?? null;
        this.accessToken = refreshed;
        return refreshed;
      }
      this.accessToken = session.access_token;
      return session.access_token;
    } catch {
      return null;
    }
  }

  /** 401: einmal Session erneuern, sonst Tracking für diese Sitzung beenden. */
  private async handleUnauthorized(): Promise<boolean> {
    try {
      const { data } = await supabase.auth.refreshSession();
      if (data.session?.access_token) {
        this.accessToken = data.session.access_token;
        return true;
      }
    } catch { /* ignore */ }
    this.disabled = true;
    await this.stop();
    return false;
  }

  async start(attempt = 0) {
    if (this.started || this.disabled) return;
    // Ohne echte User-Session würde nur der Anon-Key gesendet -> 401.
    const token = await this.ensureToken();
    if (!token) return;
    this.started = true;
    try {
      const info = collectDeviceInfo();
      const { data, error } = await this.postAudit(info, "audit-session-start");
      if (error) throw error;
      if ((data as any)?.skipped === 'database_unavailable') {
        // Use the existing bounded backoff, not auth refresh or a fake session.
        throw new Error('Audit database temporarily unavailable');
      }
      if ((data as any)?.skipped === "unauthorized") {
        this.started = false;
        await this.handleUnauthorized();
        return;
      }
      this.sessionId = (data as any)?.session_id ?? null;
      if (!this.sessionId) throw new Error("no session id");
    } catch (e) {
      // Silent — audit must never break UX. Retry a few times with backoff
      // for transient edge-runtime issues (503 / service degraded).
      console.warn("[audit] session start failed", e);
      this.started = false;
      const msg = String((e as any)?.message ?? e ?? "");
      const unauthorized = msg.includes("401") || msg.toLowerCase().includes("unauthorized");
      if (this.isFatal(e)) { this.disabled = true; return; }
      if (!unauthorized && attempt < 3) {
        const delay = 15_000 * Math.pow(2, attempt);
        window.setTimeout(() => { if (!this.started) this.start(attempt + 1); }, delay);
      }
      return;
    }

    this.attachListeners();
    this.heartbeatTimer = window.setInterval(() => this.sendHeartbeat(), 30_000);
    this.flushTimer = window.setInterval(() => this.flush(), 15_000);
    window.addEventListener("beforeunload", this.handleUnload);
  }


  async stop() {
    if (!this.started) return;
    this.started = false;
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    if (this.flushTimer) window.clearInterval(this.flushTimer);
    window.removeEventListener("beforeunload", this.handleUnload);
    await this.flush();
    await this.sendHeartbeat();
    if (this.sessionId) {
      try {
        await this.postAudit({ session_id: this.sessionId, actions: [], end_session: true });
      } catch {}
    }
    this.sessionId = null;
    this.accessToken = null;
  }

  track(action: Action) {
    if (!this.started) return;
    this.queue.push({ ...action, ts: action.ts ?? new Date().toISOString(), path: action.path ?? location.pathname });
    if (this.queue.length >= 25) this.flush();
  }

  private attachListeners = () => {
    document.addEventListener("click", this.onClick, { capture: true, passive: true });
    document.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
    document.addEventListener("keydown", this.onKey, { capture: true, passive: true });
    document.addEventListener("mousemove", this.onMove, { capture: true, passive: true });
  };

  private onClick = () => { this.counters.clicks++; this.lastActivity = Date.now(); };
  private onScroll = () => { this.counters.scrolls++; this.lastActivity = Date.now(); };
  private onKey = () => { this.counters.keystrokes++; this.lastActivity = Date.now(); };
  private onMove = () => { this.lastActivity = Date.now(); };

  private async sendHeartbeat() {
    if (!this.sessionId || !this.started || this.disabled) return;
    if (Date.now() < this.pauseUntil) return;

    const token = await this.ensureToken();
    if (!token) { await this.stop(); return; }

    const now = Date.now();
    const elapsedSec = Math.round((now - this.lastHeartbeat) / 1000);
    const idleThresholdMs = 60_000;
    const isIdle = now - this.lastActivity > idleThresholdMs;
    const activeDelta = isIdle ? 0 : elapsedSec;
    const idleDelta = isIdle ? elapsedSec : 0;
    const payload = {
      session_id: this.sessionId,
      active_delta: activeDelta,
      idle_delta: idleDelta,
      clicks: this.counters.clicks,
      scrolls: this.counters.scrolls,
      keystrokes: this.counters.keystrokes,
    };
    this.counters = { clicks: 0, scrolls: 0, keystrokes: 0 };
    this.lastHeartbeat = now;
    try {
      // Heartbeats share the stable audit batch endpoint. This avoids a second
      // high-frequency worker whose metadata load could intermittently fail.
      const { data, error } = await this.postAudit({ session_id: this.sessionId, actions: [], heartbeat: payload });
      if ((data as any)?.skipped === "unauthorized") { await this.handleUnauthorized(); return; }
      if (error) {
        const msg = String((error as any)?.message ?? "");
        if (msg.includes("401") || msg.toLowerCase().includes("unauthorized")) {
          await this.handleUnauthorized();
          return;
        }
        // Infrastrukturfehler (503 / Funktion nicht ladbar): Audit still abschalten
        if (this.isFatal(error)) { this.disabled = true; await this.stop(); return; }
        this.failureCount++;
        if (this.failureCount >= 3) {
          this.pauseUntil = Date.now() + 5 * 60_000;
          this.failureCount = 0;
        }
        return;
      }
      this.failureCount = 0;
    } catch (e) {
      if (this.isFatal(e)) { this.disabled = true; await this.stop(); return; }
      this.failureCount++;
      if (this.failureCount >= 3) {
        this.pauseUntil = Date.now() + 5 * 60_000;
        this.failureCount = 0;
      }
    }
  }


  private async flush() {
    if (!this.sessionId || this.queue.length === 0) return;
    const token = await this.ensureToken();
    if (!token) { this.queue = []; await this.stop(); return; }

    const batch = this.queue.splice(0, 100);
    try {
      const { error } = await this.postAudit({ session_id: this.sessionId, actions: batch });
      if (error && !String(error.message).includes("401")) throw error;
      if (error) {
        const msg = String((error as any)?.message ?? "");
        if (msg.includes("401") || msg.toLowerCase().includes("unauthorized")) {
          this.queue = [];
          await this.handleUnauthorized();
        }
      }
    } catch {
      // Requeue on failure (bounded)
      this.queue.unshift(...batch.slice(0, 50));
    }
  }

  /** Quiet POST to audit-track: never surfaces as an app error, never throws. */
  private async postAudit(body: unknown, fn = "audit-track"): Promise<{ data: any; error: { message: string; status?: number } | null }> {
    try {
      const token = this.accessToken ?? (await this.ensureToken());
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${fn}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token ?? ""}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      let data: any = null;
      try { data = await res.json(); } catch { /* ignore */ }
      if (!res.ok) return { data, error: { message: `${res.status} ${data?.code ?? ""}`, status: res.status } };
      // Server meldet „nicht gespeichert“: wie einen vorübergehenden Fehler behandeln (erneut einreihen, pausieren).
      if (data?.skipped === "audit_unavailable") return { data, error: { message: "audit_unavailable", status: 0 } };
      return { data, error: null };
    } catch (e: any) {
      return { data: null, error: { message: String(e?.message ?? "network"), status: 0 } };
    }
  }

  private handleUnload = () => {
    if (!this.sessionId || !this.accessToken) return;
    try {
      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/audit-track`;
      void fetch(url, {
        method: "POST",
        keepalive: true,
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ session_id: this.sessionId, actions: [], end_session: true }),
      }).catch(() => undefined);
    } catch {}
  };
}

export const auditTracker = new AuditTracker();

export function trackAudit(action: Action) { auditTracker.track(action); }
