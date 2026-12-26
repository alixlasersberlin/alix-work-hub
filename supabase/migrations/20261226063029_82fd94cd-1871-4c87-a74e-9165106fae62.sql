ALTER FUNCTION public.a6_recurring_raw_data(uuid) SET SCHEMA alix_security;
CREATE FUNCTION public.a6_recurring_raw_data(profile_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$ SELECT alix_security.a6_recurring_raw_data(profile_id); $$;
REVOKE ALL ON FUNCTION public.a6_recurring_raw_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.a6_recurring_raw_data(uuid) TO authenticated;