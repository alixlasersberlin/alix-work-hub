-- Run inside a transaction as the database administrator. No customer/calendar writes persist.
DO $test$
DECLARE expected integer; actual integer;
BEGIN
  BEGIN
    -- Stub only the event writer in this subtransaction; the real access gate remains active.
    EXECUTE $stub$CREATE OR REPLACE FUNCTION public.dispatch_sync_appointment_to_calendar(p_appointment_id uuid)
      RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
      AS 'BEGIN RETURN p_appointment_id; END'$stub$;
    SELECT count(*)::integer INTO expected FROM public.delivery_appointments WHERE planned_date IS NOT NULL;
    actual := public.dispatch_sync_all_appointments_to_calendar();
    IF actual <> expected THEN RAISE EXCEPTION 'Cron scope mismatch: % vs %', actual, expected; END IF;
    RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='rollback test writer';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
  END;
END $test$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000000"}',true);
DO $test$
BEGIN
  BEGIN
    PERFORM public.dispatch_sync_all_appointments_to_calendar();
    RAISE EXCEPTION 'Unassigned employee accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $test$;
-- Even spoofed JWT claims cannot impersonate the direct postgres cron connection.
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $test$
BEGIN
  BEGIN
    PERFORM public.dispatch_sync_all_appointments_to_calendar();
    RAISE EXCEPTION 'Spoofed cron employee accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $test$;
RESET ROLE;
SELECT set_config('request.jwt.claims','',true);
DO $test$
BEGIN
  IF has_function_privilege('anon','public.dispatch_sync_all_appointments_to_calendar()','EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous calendar synchronization exposed';
  END IF;
  IF has_function_privilege('authenticated','public.dispatch_sync_appointment_to_calendar(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Internal calendar writer exposed';
  END IF;
END $test$;