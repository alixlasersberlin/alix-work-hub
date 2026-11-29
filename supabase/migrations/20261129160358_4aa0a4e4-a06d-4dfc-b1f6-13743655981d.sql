-- Nutzerentscheid 29.11.2026: Product-Hub-Freigabe ohne Tiefenprüfung (security) und ohne Wiederherstellungstest.
-- Bleibt: aktiver Super Admin, Bestätigungstext, aktuelle Vollsicherung, Kommunikationsnachweis, Pilot-Simulation, manueller Notstopp.
CREATE OR REPLACE FUNCTION ph_signal_private.ph2_require_release_matrix(_channel text, _pilot uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE k text; p jsonb; at_time timestamptz; log_channel text; ctx text; conn jsonb; conn_time timestamptz;
BEGIN
 FOR k IN SELECT unnest(ARRAY['backup','bundle','communication','pilot_dry_run']) LOOP
   log_channel:=CASE WHEN k='backup' THEN NULL ELSE _channel END;
   SELECT payload,created_at INTO p,at_time FROM public.ph_sync_log WHERE operation='ph2_release_proof' AND channel_code IS NOT DISTINCT FROM log_channel AND payload->>'kind'=k ORDER BY created_at DESC LIMIT 1;
   ctx:=ph_signal_private.ph2_release_context(log_channel);
   IF p IS NULL OR p->>'passed' IS DISTINCT FROM 'true' OR at_time<now()-interval '24 hours' OR p->>'context' IS DISTINCT FROM ctx THEN RAISE EXCEPTION 'Freigabe gesperrt: Nachweis % fehlt, ist veraltet oder ungültig',k; END IF;
   IF k='backup' AND coalesce((p->>'backup_created_at')::timestamptz,'epoch'::timestamptz)<now()-interval '36 hours' THEN RAISE EXCEPTION 'Vollsicherung ist veraltet'; END IF;
   IF k='pilot_dry_run' AND (p->>'local_product_id' IS DISTINCT FROM _pilot::text OR p->>'slug' IS DISTINCT FROM 'alix-alexion-ai' OR p->>'receiver_confirmed' IS DISTINCT FROM 'true' OR NOT EXISTS(SELECT 1 FROM public.ph_products WHERE id=_pilot AND alix_product_id=p->>'alix_product_id')) THEN RAISE EXCEPTION 'Pilotnachweis stimmt nicht mit Alix Alexion AI überein'; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM public.ph_products WHERE id=_pilot AND slug='alix-alexion-ai') THEN RAISE EXCEPTION 'Nur Alix Alexion AI mit Slug alix-alexion-ai ist als Pilotgerät vorgesehen'; END IF;
 SELECT payload,created_at INTO conn,conn_time FROM public.ph_sync_log WHERE operation='ph2_connection_test' AND channel_code=_channel ORDER BY created_at DESC LIMIT 1;
 IF conn IS NULL OR conn_time<now()-interval '24 hours' OR conn->>'context' IS DISTINCT FROM ph_signal_private.ph2_release_context(_channel) OR conn->>'result' IS DISTINCT FROM 'accepted' OR conn->>'signature' IS DISTINCT FROM 'verified' OR conn->>'receipt' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Vollständiger Verbindungstest mit Signatur und Rückmeldung fehlt'; END IF;
END $function$;

DO $mig$
DECLARE r record; def text; nd text;
  old_flags constant text := '"enabled":true,"backup_verified":true,"restore_verified":true,"communication_verified":true';
  old_v10 constant text := $q$IF NOT g.value @> '{"backup_verified":true}'::jsonb OR (NOT (_channel='de' AND _mode='pilot' AND EXISTS(SELECT 1 FROM public.ph_products WHERE id=selected AND slug='alix-alexion-ai')) AND NOT g.value @> '{"restore_verified":true}'::jsonb) THEN RAISE EXCEPTION 'Freigabe gesperrt: Nachweis für Vollsicherung, Wiederherstellung oder Kommunikation fehlt'; END IF;$q$;
  new_v10 constant text := $q$IF NOT g.value @> '{"backup_verified":true}'::jsonb THEN RAISE EXCEPTION 'Freigabe gesperrt: aktuelle Vollsicherung fehlt'; END IF;$q$;
BEGIN
 FOR r IN SELECT unnest(ARRAY['public.ph2_channel_allowed(text,uuid)','public.ph2_claim(boolean,integer)','public.ph2_arm_retries()']) AS sig LOOP
   def:=pg_get_functiondef(r.sig::regprocedure);
   nd:=replace(def,old_flags,'"enabled":true,"backup_verified":true');
   IF nd=def THEN RAISE EXCEPTION 'Freigabebedingung in % nicht gefunden', r.sig; END IF;
   EXECUTE nd;
 END LOOP;
 def:=pg_get_functiondef('ph_signal_private.ph2_set_operating_mode_v10(text,text,uuid,text,integer)'::regprocedure);
 nd:=replace(def,old_v10,new_v10);
 IF nd=def THEN RAISE EXCEPTION 'Wiederherstellungsbedingung in ph2_set_operating_mode_v10 nicht gefunden'; END IF;
 EXECUTE nd;
 def:=pg_get_functiondef('ph_signal_private.ph2_lift_emergency_stop(text,integer)'::regprocedure);
 nd:=replace(def,'Notstopp ausdrücklich manuell aufgehoben (Wiederherstellungstest per Nutzerentscheid nur für DE-Pilot verzichtet)','Notstopp ausdrücklich manuell aufgehoben (Wiederherstellungstest und Tiefenprüfung per Nutzerentscheid nicht erforderlich)');
 EXECUTE nd;
END $mig$;