CREATE OR REPLACE FUNCTION public.dispatch_sync_all_appointments_to_calendar()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE r record; n integer:=0;
 v_internal_cron boolean := session_user = 'postgres'
  AND current_setting('role',true) = 'none'
  AND (SELECT auth.uid()) IS NULL
  AND COALESCE((SELECT auth.role()),'') = '';
BEGIN
 IF NOT v_internal_cron AND public.can_plan_delivery() IS NOT TRUE THEN
  RAISE EXCEPTION 'Keine Planungsberechtigung' USING ERRCODE='42501';
 END IF;
 FOR r IN SELECT a.id FROM public.delivery_appointments a WHERE a.planned_date IS NOT NULL
  AND (v_internal_cron OR EXISTS (SELECT 1 FROM public.user_tenant_access uta JOIN public.tenants t ON t.id=uta.tenant_id WHERE uta.user_id=(SELECT auth.uid()) AND t.is_active IS TRUE AND t.id=a.tenant_id))
 LOOP
  IF public.dispatch_sync_appointment_to_calendar(r.id) IS NOT NULL THEN n:=n+1; END IF;
 END LOOP;
 RETURN n;
END $function$;
REVOKE EXECUTE ON FUNCTION public.dispatch_sync_all_appointments_to_calendar() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.dispatch_sync_all_appointments_to_calendar() TO authenticated,service_role;
COMMENT ON FUNCTION public.dispatch_sync_all_appointments_to_calendar() IS 'Direct postgres cron sessions without an assumed role or JWT use the existing planned-appointment scope. Employee calls retain planning-role and tenant checks; SECURITY DEFINER current_user never authorizes cron.';
DO $test$
DECLARE expected integer; actual integer;
BEGIN
 BEGIN
  EXECUTE $stub$CREATE OR REPLACE FUNCTION public.dispatch_sync_appointment_to_calendar(p_appointment_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS 'BEGIN RETURN p_appointment_id; END'$stub$;
  SELECT count(*)::integer INTO expected FROM public.delivery_appointments WHERE planned_date IS NOT NULL;
  actual := public.dispatch_sync_all_appointments_to_calendar();
  IF actual <> expected THEN RAISE EXCEPTION 'Cron scope mismatch: % vs %',actual,expected; END IF;
  RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='rollback test writer';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
 END;
END $test$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000000"}',true);
DO $test$ BEGIN
 BEGIN PERFORM public.dispatch_sync_all_appointments_to_calendar(); RAISE EXCEPTION 'Unassigned employee accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $test$ BEGIN
 BEGIN PERFORM public.dispatch_sync_all_appointments_to_calendar(); RAISE EXCEPTION 'Spoofed cron employee accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
SELECT set_config('request.jwt.claims','',true);
DO $test$ BEGIN
 IF has_function_privilege('anon','public.dispatch_sync_all_appointments_to_calendar()','EXECUTE') THEN RAISE EXCEPTION 'Anonymous calendar synchronization exposed'; END IF;
 IF has_function_privilege('authenticated','public.dispatch_sync_appointment_to_calendar(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Internal calendar writer exposed'; END IF;
END $test$;