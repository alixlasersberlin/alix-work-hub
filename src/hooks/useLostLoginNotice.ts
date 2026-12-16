import { useEffect } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

const NOTICE_ID = 'lost-login';
const CHECK_MS = 15_000;
export const LOST_LOGIN_TEXT = 'Ihre Anmeldung ist abgelaufen. Änderungen werden nicht mehr gespeichert – bitte die Seite neu laden und erneut anmelden.';

/** Two misses in a row count as lost, so one slow storage answer does not raise a false alarm. */
export function nextLostLoginState(misses: number, hasSession: boolean) {
  const next = hasSession ? 0 : misses + 1;
  return { misses: next, lost: next >= 2 };
}

/**
 * Warns when the screen still shows a signed-in user but the connection has lost its login:
 * every save would then arrive unauthenticated and fail with a misleading access-rule error.
 * Display only — it never signs anyone in or out.
 */
export function useLostLoginNotice(userId: string | null | undefined) {
  useEffect(() => {
    if (!userId) { toast.dismiss(NOTICE_ID); return; }
    let misses = 0;
    let stopped = false;
    const check = async () => {
      let hasSession = true;
      try { hasSession = Boolean((await supabase.auth.getSession()).data.session); } catch { return; }
      if (stopped) return;
      const state = nextLostLoginState(misses, hasSession);
      misses = state.misses;
      if (state.lost) {
        toast.error(LOST_LOGIN_TEXT, { id: NOTICE_ID, duration: Infinity, action: { label: 'Neu laden', onClick: () => window.location.reload() } });
      } else if (hasSession) toast.dismiss(NOTICE_ID);
    };
    const timer = window.setInterval(check, CHECK_MS);
    window.addEventListener('focus', check);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('focus', check); toast.dismiss(NOTICE_ID); };
  }, [userId]);
}
