ALTER FUNCTION public.fibu_light_handover_flags() SET SCHEMA finance_handover_private;
REVOKE ALL ON FUNCTION finance_handover_private.fibu_light_handover_flags() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance_handover_private.fibu_light_handover_flags() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fibu_light_handover_flags()
RETURNS TABLE (invoice_id uuid, handed_over_to text, handed_over_at date, handed_over_partner text)
LANGUAGE sql
STABLE SECURITY INVOKER
SET search_path = public
AS $$
  SELECT * FROM finance_handover_private.fibu_light_handover_flags();
$$;
REVOKE ALL ON FUNCTION public.fibu_light_handover_flags() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fibu_light_handover_flags() TO authenticated, service_role;