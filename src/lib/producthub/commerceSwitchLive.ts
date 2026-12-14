import { supabase } from '@/integrations/supabase/client';
import { readSessionAal, setCommerceEnabled, type SwitchDeps } from './commerceSwitch';

/** Anbindung des ALIX-Commerce-Schalters an die angemeldete Sitzung; der Server prüft Rolle und zweiten Faktor. */
export const liveSwitchDeps: SwitchDeps = {
  set: (productId, enabled) => setCommerceEnabled(supabase as any, productId, enabled),
  getAal: () => readSessionAal(supabase as any),
};
