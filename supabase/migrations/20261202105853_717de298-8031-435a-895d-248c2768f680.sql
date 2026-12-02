
CREATE SCHEMA IF NOT EXISTS ofc_private;
REVOKE ALL ON SCHEMA ofc_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA ofc_private TO authenticated, service_role;

ALTER FUNCTION public.ofc_reassign_offer(uuid, uuid) SET SCHEMA ofc_private;
ALTER FUNCTION public.ofc_release_legacy(integer, uuid) SET SCHEMA ofc_private;
REVOKE ALL ON FUNCTION ofc_private.ofc_reassign_offer(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION ofc_private.ofc_release_legacy(integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ofc_private.ofc_reassign_offer(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ofc_private.ofc_release_legacy(integer, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ofc_reassign_offer(_offer_id uuid, _employee_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  SELECT ofc_private.ofc_reassign_offer(_offer_id, _employee_id);
$$;
CREATE OR REPLACE FUNCTION public.ofc_release_legacy(_limit integer, _employee_id uuid DEFAULT NULL)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  SELECT ofc_private.ofc_release_legacy(_limit, _employee_id);
$$;
REVOKE ALL ON FUNCTION public.ofc_reassign_offer(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ofc_release_legacy(integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ofc_reassign_offer(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ofc_release_legacy(integer, uuid) TO authenticated, service_role;
