import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User, Session } from '@supabase/supabase-js';
import { useLostLoginNotice } from './useLostLoginNotice';
import { authIdleMinutes } from './authIdleTimeout';

interface UserProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  account_status: string;
  invitation_status: string;
  is_active: boolean;
  password_reset_required: boolean;
  phone_number: string | null;
}

export type AccountBlockReason = 'inactive' | 'not_accepted' | 'password_reset' | null;
export type MfaState = 'unknown' | 'not_enrolled' | 'challenge_required' | 'verified';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  roles: string[];
  loading: boolean;
  blockReason: AccountBlockReason;
  mfaState: MfaState;
  refreshMfaState: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  hasRole: (role: string) => boolean;
  hasAnyRole: (roles: string[]) => boolean;
  isAdmin: boolean;
  isOtpVerified: boolean;
  refreshProfile: () => Promise<void>;
  impersonatedUserId: string | null;
  impersonatedName: string | null;
  stopImpersonation: () => void;
}

const IMPERSONATE_KEY = 'alixwork.impersonate_user_id';

const defaultAuthContext: AuthContextType = {
  user: null,
  session: null,
  profile: null,
  roles: [],
  loading: false,
  blockReason: null,
  mfaState: 'unknown',
  refreshMfaState: async () => {},
  signIn: async () => ({ error: new Error('AuthProvider ist nicht initialisiert') }),
  signOut: async () => {},
  hasRole: () => false,
  hasAnyRole: () => false,
  isAdmin: false,
  isOtpVerified: true,
  refreshProfile: async () => {},
  impersonatedUserId: null,
  impersonatedName: null,
  stopImpersonation: () => {},
};

const AuthContext = createContext<AuthContextType>(defaultAuthContext);

function getBlockReason(profile: UserProfile | null): AccountBlockReason {
  if (!profile) return null;
  if (profile.account_status !== 'active' || !profile.is_active) return 'inactive';
  if (profile.invitation_status !== 'accepted') return 'not_accepted';
  if (profile.password_reset_required) return 'password_reset';
  return null;
}

const MFA_TAB_KEY = 'alixwork.mfa_verified_tab';
const MFA_GRACE_KEY = 'alixwork.mfa_grace_until';
const MFA_PRIV_KEY = 'alixwork.mfa_privileged';
const MFA_SMS_TAB_KEY = 'alixwork.mfa_sms_verified_tab';
const MFA_GRACE_MS = 48 * 60 * 60 * 1000; // 48 Stunden – SMS-Code max. 1× pro 48 h je Gerät
const MFA_GRACE_USER_KEY = 'alixwork.mfa_grace_user';
let keepMfaGraceOnSignOut = false;

/** Beendet das 48h-Fenster sofort (Logout, Benutzerwechsel, Sicherheitsrisiko). */
export function clearMfaGrace() {
  try { localStorage.removeItem(MFA_GRACE_KEY); } catch { /* ignore */ }
  try { localStorage.removeItem(MFA_GRACE_USER_KEY); } catch { /* ignore */ }
}

const MFA_TAB_USER_KEY = 'alixwork.mfa_verified_user';

async function rememberMfaUser() {
  // Session-User nachtragen (Storage-Adapter-unabhängig)
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data?.session?.user?.id;
    if (uid) sessionStorage.setItem(MFA_TAB_USER_KEY, uid);
  } catch { /* ignore */ }
}


export async function markMfaVerifiedThisTab() {
  try { sessionStorage.setItem(MFA_TAB_KEY, '1'); } catch { /* ignore */ }
  // Nach erfolgreicher Code-Prüfung startet ein 48h-Fenster auf diesem Gerät (an den Benutzer gebunden)
  try { localStorage.setItem(MFA_GRACE_KEY, String(Date.now() + MFA_GRACE_MS)); } catch { /* ignore */ }
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data?.session?.user?.id;
    if (uid) localStorage.setItem(MFA_GRACE_USER_KEY, uid);
  } catch { /* ignore */ }
  await rememberMfaUser();
}

/** Nach erfolgreicher SMS-Verifikation (eigener Faktor, kein Supabase-AAL2). */
export async function markMfaSmsVerifiedThisTab() {
  try { sessionStorage.setItem(MFA_SMS_TAB_KEY, '1'); } catch { /* ignore */ }
  await markMfaVerifiedThisTab();
}


function isMfaSmsVerifiedThisTab() {
  try { return sessionStorage.getItem(MFA_SMS_TAB_KEY) === '1'; } catch { return false; }
}

/** True, wenn die MFA-Markierung zu genau diesem User gehört. */
function mfaMarkerBelongsTo(userId?: string | null) {
  try {
    const stored = sessionStorage.getItem(MFA_TAB_USER_KEY);
    return !!userId && !!stored && stored === userId;
  } catch { return false; }
}

export function clearMfaTabMarker() {
  try { sessionStorage.removeItem(MFA_TAB_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(MFA_SMS_TAB_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(MFA_TAB_USER_KEY); } catch { /* ignore */ }
}


/** Super Admin / Admin bleiben streng (OTP je Session), alle anderen nutzen das 24h-Fenster. */
export function setMfaPrivileged(privileged: boolean) {
  try { localStorage.setItem(MFA_PRIV_KEY, privileged ? '1' : '0'); } catch { /* ignore */ }
}

function isMfaPrivileged() {
  try { return localStorage.getItem(MFA_PRIV_KEY) !== '0'; } catch { return true; }
}

function isMfaVerifiedThisTab() {
  try { return sessionStorage.getItem(MFA_TAB_KEY) === '1'; } catch { return false; }
}

function isMfaWithinGrace(userId?: string | null) {
  try {
    const raw = localStorage.getItem(MFA_GRACE_KEY);
    if (!raw) return false;
    const until = Number(raw);
    const owner = localStorage.getItem(MFA_GRACE_USER_KEY);
    // Fenster gehört einem anderen Benutzer → Sicherheitsrisiko, verwerfen
    if (!Number.isFinite(until) || !owner || (userId && owner !== userId)) { clearMfaGrace(); return false; }
    if (Date.now() < until) return true;
    clearMfaGrace();
    return false;
  } catch { return false; }
}

async function hasEnabledSmsFactor(): Promise<boolean> {
  try {
    const { data: u } = await supabase.auth.getUser();
    if (!u?.user?.id) return false;
    const { data } = await supabase
      .from('mfa_sms_factors')
      .select('enabled, verified_at')
      .eq('user_id', u.user.id)
      .maybeSingle();
    return !!data?.enabled && !!data?.verified_at;
  } catch { return false; }
}

async function computeMfaState(): Promise<MfaState> {
  try {
    const { data: sess } = await supabase.auth.getSession();
    const uid = sess?.session?.user?.id ?? null;
    // SMS-Zweitfaktor wurde in diesem Tab erfolgreich verifiziert (serverseitig geprüft).
    // Das hebt kein Supabase-AAL an, gilt aber als vollwertige Zweitfaktor-Verifikation.
    if (isMfaSmsVerifiedThisTab()) return 'verified';

    const { data: factorsData } = await supabase.auth.mfa.listFactors();
    const verifiedTotp = (factorsData?.totp ?? []).filter((f: any) => f.status === 'verified');
    if (verifiedTotp.length === 0) {
      // Alternative: SMS-Zweitfaktor (Super Admin)
      if (await hasEnabledSmsFactor()) {
        if (isMfaVerifiedThisTab()) return 'verified';
        // Auch privilegierte Rollen: SMS-Code nur einmal pro 24 Stunden pro Gerät.
        if (isMfaWithinGrace(uid)) return 'verified';
        return 'challenge_required';
      }

      return 'not_enrolled';
    }

    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    // Grace nach erfolgreichem TOTP: Tab gilt automatisch als verifiziert.
    if (aalData?.currentLevel === 'aal2' && (isMfaVerifiedThisTab() || isMfaWithinGrace(uid))) {
      if (!isMfaVerifiedThisTab()) {
        try { sessionStorage.setItem(MFA_TAB_KEY, '1'); } catch { /* ignore */ }
      }
      return 'verified';
    }
    // OTP nur einmal pro 24 Stunden pro Gerät (auch für privilegierte Rollen).
    if (isMfaWithinGrace(uid)) {
      try { sessionStorage.setItem(MFA_TAB_KEY, '1'); } catch { /* ignore */ }
      return 'verified';
    }

    return 'challenge_required';
  } catch {
    return 'unknown';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [mfaState, setMfaState] = useState<MfaState>('unknown');
  const [impersonatedUserId, setImpersonatedUserId] = useState<string | null>(() => {
    try { return sessionStorage.getItem(IMPERSONATE_KEY); } catch { return null; }
  });
  const [impersonatedName, setImpersonatedName] = useState<string | null>(null);

  useLostLoginNotice(user?.id);

  async function fetchProfile(userId: string) {
    const { data } = await supabase
      .from('user_profiles')
      .select('id, full_name, email, account_status, invitation_status, is_active, password_reset_required, phone_number')
      .eq('id', userId)
      .maybeSingle();
    setProfile(data);
    return data;
  }

  async function fetchRoles(userId: string) {
    const { data, error } = await (supabase as any).rpc('get_current_user_role_names');
    if (error || !Array.isArray(data)) {
      setRoles([]);
      return [] as string[];
    }
    const list = (data as any[]).filter(Boolean) as string[];
    setRoles(list);
    return list;
  }

  async function applyImpersonation(realRoles: string[], targetId: string) {
    // Nur zulässig, wenn der eingeloggte User tatsächlich Super Admin ist
    if (!realRoles.includes('Super Admin')) {
      try { sessionStorage.removeItem(IMPERSONATE_KEY); } catch { /* ignore */ }
      setImpersonatedUserId(null);
      setImpersonatedName(null);
      return;
    }
    const [{ data: prof }, { data: ur }] = await Promise.all([
      supabase.from('user_profiles').select('full_name, email').eq('id', targetId).maybeSingle(),
      supabase.from('user_roles').select('roles(name)').eq('user_id', targetId),
    ]);
    setImpersonatedName((prof as any)?.full_name ?? (prof as any)?.email ?? targetId);
    const names = (ur ?? []).map((r: any) => r.roles?.name).filter(Boolean) as string[];
    setRoles(names);
  }

  const stopImpersonation = useCallback(() => {
    try { sessionStorage.removeItem(IMPERSONATE_KEY); } catch { /* ignore */ }
    setImpersonatedUserId(null);
    setImpersonatedName(null);
    // Neu laden, damit Rollen wieder frisch aus dem echten User geladen werden
    window.location.reload();
  }, []);

  const refreshMfaState = useCallback(async () => {
    setMfaState(await computeMfaState());
  }, []);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      // Bei echtem Sign-Out oder Wechsel des Users MFA erneut verlangen.
      // Wichtig: Beim Wiederherstellen der Session nach einem Reload feuert
      // Supabase ebenfalls SIGNED_IN – dann darf die Markierung NICHT gelöscht
      // werden, sonst landet man direkt nach erfolgreicher SMS-Prüfung wieder
      // auf /mfa-challenge.
      if (event === 'SIGNED_OUT') {
        clearMfaTabMarker();
        // Logout (manuell, Sitzung widerrufen, anderes Gerät) beendet das 48h-Fenster.
        // Ausnahme: automatische Abmeldung wegen Inaktivität.
        if (!keepMfaGraceOnSignOut) clearMfaGrace();
        keepMfaGraceOnSignOut = false;
      } else if (event === 'USER_UPDATED') {
        // Passwort/E-Mail geändert = Sicherheitsrelevant → neuer Code nötig
        clearMfaTabMarker();
        clearMfaGrace();
      } else if (event === 'SIGNED_IN') {
        if (!mfaMarkerBelongsTo(session?.user?.id)) clearMfaTabMarker();
      }


      setSession(session);
      setUser(session?.user ?? null);

      if (session?.user) {
        setTimeout(async () => {
          await fetchProfile(session.user.id);
          const realRoles = await fetchRoles(session.user.id);
          { let simId: string | null = null; try { simId = sessionStorage.getItem(IMPERSONATE_KEY); } catch { /* ignore */ } if (simId) await applyImpersonation(realRoles, simId); }
          setMfaState(await computeMfaState());
        }, 0);
      } else {
        setProfile(null);
        setRoles([]);
        setMfaState('unknown');
      }
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        (async () => {
          await fetchProfile(session.user.id);
          const realRoles = await fetchRoles(session.user.id);
          { let simId: string | null = null; try { simId = sessionStorage.getItem(IMPERSONATE_KEY); } catch { /* ignore */ } if (simId) await applyImpersonation(realRoles, simId); }
          setMfaState(await computeMfaState());
          setLoading(false);
        })();
      } else {
        setLoading(false);
      }
    });

    // Beim Tab-Fokus / Sichtbarkeitswechsel Profil und Rollen neu laden,
    // damit Rollen-Änderungen ohne erneutes Login wirksam werden.
    const onFocus = () => {
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (session?.user) {
          fetchProfile(session.user.id);
          // Simulation beibehalten: sonst überschreiben die echten Rollen die Ansicht
          void fetchRoles(session.user.id).then((realRoles) => {
            let simId: string | null = null;
            try { simId = sessionStorage.getItem(IMPERSONATE_KEY); } catch { /* ignore */ }
            if (simId) return applyImpersonation(realRoles, simId);
          });
        }
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') onFocus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);


  const signIn = async (email: string, password: string) => {
    clearMfaTabMarker();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? new Error(error.message) : null };
  };

  const signOut = async () => {
    clearMfaTabMarker();
    if (!keepMfaGraceOnSignOut) clearMfaGrace();
    // Zero-Trust: Offline-Daten (Kalender-Outbox etc.) beim Logout löschen
    try {
      const { clearQueue } = await import('@/lib/offline/kalender-queue');
      await clearQueue();
      // Alle App-eigenen IndexedDB-Datenbanken wegwerfen
      const dbs = (indexedDB as any).databases ? await (indexedDB as any).databases() : [];
      for (const db of dbs) {
        if (db?.name && /alixwork|kalender|dispatch|offline/i.test(db.name)) {
          try { indexedDB.deleteDatabase(db.name); } catch {}
        }
      }
      // Session/Local Storage der App leeren (Auth-Session behält Supabase selbst)
      try { sessionStorage.clear(); } catch {}
    } catch {}
    await supabase.auth.signOut();
    setUser(null);
    setSession(null);
    setProfile(null);
    setRoles([]);
    setMfaState('unknown');
  };

  const refreshProfile = useCallback(async () => {
    if (user) {
      await fetchProfile(user.id);
      await fetchRoles(user.id);
    }
  }, [user]);

  // Privileg-Flag für die MFA-Politik (Admins streng, andere 24h-Fenster)
  const isPrivilegedSession = roles.includes('Super Admin') || roles.includes('Admin');
  useEffect(() => {
    if (!user || roles.length === 0) return;
    setMfaPrivileged(isPrivilegedSession);
  }, [user, roles, isPrivilegedSession]);

  // Idle-Auto-Logout nach Inaktivität (Security-Baseline)
  // Super Admin: 24 Std. · Mobil ohne Admin-Rechte: 15 Min. · sonst: 30 Min.
  const isSuperAdminSession = roles.includes('Super Admin');
  useEffect(() => {
    if (!user) return;
    const isMobileSession = typeof window !== 'undefined'
      && (window.matchMedia?.('(max-width: 768px)').matches || /iPhone|Android|iPad|Mobile/i.test(navigator.userAgent));
    const IDLE_MINUTES = authIdleMinutes(isSuperAdminSession, isPrivilegedSession, isMobileSession);
    const IDLE_MS = IDLE_MINUTES * 60 * 1000;
    let timer: number | undefined;

    const reset = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        try {
          // toast nur best-effort, dynamic import um Zyklen zu vermeiden
          const { toast } = await import('sonner');
          toast.warning(`Automatisch abgemeldet wegen Inaktivität (${IDLE_MINUTES} Min.)`);
        } catch { /* ignore */ }
        keepMfaGraceOnSignOut = true;
        await signOut();
      }, IDLE_MS);
    };

    const events: string[] = [
      'mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel',
    ];
    const handler = () => {
      if (document.visibilityState === 'hidden') return;
      reset();
    };
    events.forEach((ev) => window.addEventListener(ev, handler, { passive: true } as any));
    document.addEventListener('visibilitychange', handler);
    reset();

    return () => {
      if (timer) window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, handler));
      document.removeEventListener('visibilitychange', handler);
    };
  }, [user, isSuperAdminSession, isPrivilegedSession]);

  // Admin inherits all Super Admin privileges (mirrors DB has_role()).
  const hasRoleRaw = (role: string) => roles.includes(role);
  const hasRole = (role: string) =>
    hasRoleRaw(role) || (role === 'Super Admin' && hasRoleRaw('Admin'));
  const hasAnyRole = (checkRoles: string[]) => checkRoles.some(r => hasRole(r));
  const isAdmin = hasRoleRaw('Super Admin') || hasRoleRaw('Admin');
  const blockReason = getBlockReason(profile);
  const isOtpVerified = mfaState === 'verified';

  return (
    <AuthContext.Provider value={{
      user, session, profile, roles, loading, blockReason,
      mfaState, refreshMfaState,
      signIn, signOut,
      hasRole, hasAnyRole, isAdmin, isOtpVerified, refreshProfile,
      impersonatedUserId, impersonatedName, stopImpersonation,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
