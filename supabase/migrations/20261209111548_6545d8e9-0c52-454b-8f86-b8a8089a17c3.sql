CREATE OR REPLACE FUNCTION public.trg_invoice_handover_recompute()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contrib numeric := 0;
  v_sign int := 0;
BEGIN
  IF OLD.handed_over_to IS NULL AND NEW.handed_over_to IS NOT NULL THEN v_sign := -1;
  ELSIF OLD.handed_over_to IS NOT NULL AND NEW.handed_over_to IS NULL THEN v_sign := 1;
  END IF;
  IF v_sign = 0 OR NEW.customer_id IS NULL THEN RETURN NEW; END IF;

  IF NEW.due_date < CURRENT_DATE AND COALESCE(NEW.status, '') NOT IN ('void', 'draft', 'cancelled') THEN
    v_contrib := GREATEST(COALESCE(NEW.balance, 0), 0);
  END IF;
  IF v_contrib = 0 THEN RETURN NEW; END IF;

  -- Nur der Anteil dieser einen Rechnung; der übrige Stand des Kunden bleibt unverändert
  UPDATE public.finance_accounts fa
     SET overdue_balance = GREATEST(COALESCE(fa.overdue_balance, 0) + v_sign * v_contrib, 0),
         updated_at = now()
   WHERE fa.customer_id IN (SELECT c.id FROM public.customers c WHERE c.external_customer_id = NEW.customer_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_invoice_handover_recompute() FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.finance_recompute_overdue(uuid[]);