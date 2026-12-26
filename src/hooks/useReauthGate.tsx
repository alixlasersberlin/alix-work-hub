import { useCallback, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

/**
 * Zero-Trust Re-Auth-Gate.
 *
 * Nutzung:
 *   const { gate, dialogProps } = useReauthGate('device.block');
 *   const onBlock = () => gate(() => actuallyBlock());
 *   ...
 *   <ReauthDialog {...dialogProps} />
 *
 * Cache: 5 Minuten pro purpose in sessionStorage. Ist der Cache noch
 * gültig, wird die Aktion direkt ausgeführt (kein Modal).
 */
export function useReauthGate(purpose: string, reason?: string) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<null | (() => void | Promise<void>)>(null);

  const isCachedValid = useCallback(async () => {
    const { data, error } = await supabase.auth.getClaims();
    const claims = data?.claims;
    if (error || claims?.aal !== 'aal2' || !Array.isArray(claims.amr)) return false;
    const now = Date.now() / 1000;
    return claims.amr.some((m: any) => m.method === 'totp' && Number(m.timestamp) >= now - 300 && Number(m.timestamp) <= now + 30);
  }, []);

  const gate = useCallback(async (action: () => void | Promise<void>) => {
    if (await isCachedValid()) {
      void action();
      return;
    }
    setPending(() => action);
    setOpen(true);
  }, [isCachedValid]);

  const dialogProps = {
    open,
    purpose,
    reason,
    onClose: () => { setOpen(false); setPending(null); },
    onSuccess: () => {
      const a = pending;
      setPending(null);
      setOpen(false);
      if (a) void a();
    },
  };

  return { gate, dialogProps, isCachedValid };
}
