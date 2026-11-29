-- Nutzerentscheid 29.11.2026: Wiederherstellungstest wird ausschließlich für den Einzelgeräte-Pilot
-- (DE, Alix Alexion AI) bewusst nicht verlangt. Vollbetrieb und COM verlangen ihn weiterhin.
CREATE OR REPLACE FUNCTION ph_signal_private.ph2_lift_emergency_stop(_confirmation text, _revision integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE g public.ph_settings; v jsonb; p jsonb; stamp timestamptz;
BEGIN
 PERFORM ph_signal_private.ph2_require_super_admin();
 IF _confirmation IS DISTINCT FROM 'NOTSTOPP AUFHEBEN' THEN RAISE EXCEPTION 'Ausdrückliche Bestätigung fehlt'; END IF;
 SELECT * INTO g FROM public.ph_settings WHERE key='ph2_activation' FOR UPDATE;
 IF _revision IS DISTINCT FROM coalesce((g.value->>'revision')::integer,0) THEN RAISE EXCEPTION 'Stand wurde inzwischen geändert; bitte neu laden'; END IF;
 SELECT payload,created_at INTO p,stamp FROM public.ph_sync_log WHERE operation='ph2_release_proof' AND payload->>'kind'='backup' AND channel_code IS NULL ORDER BY created_at DESC LIMIT 1;
 IF p IS NULL OR p->>'passed' IS DISTINCT FROM 'true' OR stamp<now()-interval '24 hours' OR p->>'context' IS DISTINCT FROM ph_signal_private.ph2_release_context(NULL) THEN RAISE EXCEPTION 'Notstopp bleibt: aktueller Nachweis backup fehlt'; END IF;
 IF NOT g.value @> '{"backup_verified":true}'::jsonb THEN RAISE EXCEPTION 'Vollsicherung fehlt'; END IF;
 v:=g.value||jsonb_build_object('emergency_stopped',false,'revision',_revision+1,'emergency_lifted_by',auth.uid(),'emergency_lifted_at',clock_timestamp(),'restore_waived_for_pilot',NOT coalesce((g.value->>'restore_verified')::boolean,false));
 UPDATE public.ph_settings SET value=v,updated_at=clock_timestamp(),updated_by=auth.uid() WHERE id=g.id;
 INSERT INTO public.ph_sync_log(direction,operation,status,message,payload) VALUES('internal','ph2_emergency_lift','ok','Notstopp ausdrücklich manuell aufgehoben (Wiederherstellungstest per Nutzerentscheid nur für DE-Pilot verzichtet)',jsonb_build_object('requested_by',auth.uid(),'revision',_revision+1,'restore_verified',coalesce((g.value->>'restore_verified')::boolean,false)));
 RETURN v;
END $function$;

CREATE OR REPLACE FUNCTION ph_signal_private.ph2_require_release_matrix(_channel text, _pilot uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE k text; p jsonb; at_time timestamptz; log_channel text; ctx text; conn jsonb; conn_time timestamptz; waive boolean;
BEGIN
 SELECT _channel='de' AND coalesce(value->'channels'->'de'->>'mode','blocked')<>'full' INTO waive FROM public.ph_settings WHERE key='ph2_activation';
 FOR k IN SELECT unnest(ARRAY['backup','restore','bundle','communication','pilot_dry_run','security']) LOOP
   IF k='restore' AND coalesce(waive,false) THEN CONTINUE; END IF;
   log_channel:=CASE WHEN k IN ('backup','restore','security') THEN NULL ELSE _channel END;
   SELECT payload,created_at INTO p,at_time FROM public.ph_sync_log WHERE operation='ph2_release_proof' AND channel_code IS NOT DISTINCT FROM log_channel AND payload->>'kind'=k ORDER BY created_at DESC LIMIT 1;
   ctx:=ph_signal_private.ph2_release_context(log_channel);
   IF p IS NULL OR p->>'passed' IS DISTINCT FROM 'true' OR at_time<now()-interval '24 hours' OR p->>'context' IS DISTINCT FROM ctx THEN RAISE EXCEPTION 'Freigabe gesperrt: Nachweis % fehlt, ist veraltet oder ungültig',k; END IF;
   IF k='backup' AND coalesce((p->>'backup_created_at')::timestamptz,'epoch'::timestamptz)<now()-interval '36 hours' THEN RAISE EXCEPTION 'Vollsicherung ist veraltet'; END IF;
   IF k='restore' AND NOT p @> '{"isolated":true,"complete":true,"manifest_verified":true,"read_api_verified":true}'::jsonb THEN RAISE EXCEPTION 'Isolierte Wiederherstellung fehlt'; END IF;
   IF k='pilot_dry_run' AND (p->>'local_product_id' IS DISTINCT FROM _pilot::text OR p->>'slug' IS DISTINCT FROM 'alix-alexion-ai' OR p->>'receiver_confirmed' IS DISTINCT FROM 'true' OR NOT EXISTS(SELECT 1 FROM public.ph_products WHERE id=_pilot AND alix_product_id=p->>'alix_product_id')) THEN RAISE EXCEPTION 'Pilotnachweis stimmt nicht mit Alix Alexion AI überein'; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM public.ph_products WHERE id=_pilot AND slug='alix-alexion-ai') THEN RAISE EXCEPTION 'Nur Alix Alexion AI mit Slug alix-alexion-ai ist als Pilotgerät vorgesehen'; END IF;
 SELECT payload,created_at INTO conn,conn_time FROM public.ph_sync_log WHERE operation='ph2_connection_test' AND channel_code=_channel ORDER BY created_at DESC LIMIT 1;
 IF conn IS NULL OR conn_time<now()-interval '24 hours' OR conn->>'context' IS DISTINCT FROM ph_signal_private.ph2_release_context(_channel) OR conn->>'result' IS DISTINCT FROM 'accepted' OR conn->>'signature' IS DISTINCT FROM 'verified' OR conn->>'receipt' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Vollständiger Verbindungstest mit Signatur und Rückmeldung fehlt'; END IF;
END $function$;