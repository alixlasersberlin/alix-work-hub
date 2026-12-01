CREATE OR REPLACE FUNCTION public.finance_payment_request_insert_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF auth.role() = 'service_role' OR (actor IS NULL AND current_user NOT IN ('authenticated', 'anon')) THEN
    RETURN NEW;
  END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'Authentifizierter Antragsteller erforderlich' USING ERRCODE = '42501'; END IF;
  IF NEW.status IS DISTINCT FROM 'pending' OR NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL OR NEW.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'Neue Zahlungsanträge müssen ohne Genehmigung offen beginnen' USING ERRCODE = '23514';
  END IF;
  IF NEW.requested_by IS NOT NULL AND NEW.requested_by IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'Fremder Antragsteller nicht zulässig' USING ERRCODE = '42501';
  END IF;
  NEW.requested_by := actor;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_payment_request_insert_guard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_payment_request_insert_guard() TO authenticated, service_role;
CREATE TRIGGER finance_payment_request_insert_guard
BEFORE INSERT ON public.finance_payment_approvals
FOR EACH ROW EXECUTE FUNCTION public.finance_payment_request_insert_guard();