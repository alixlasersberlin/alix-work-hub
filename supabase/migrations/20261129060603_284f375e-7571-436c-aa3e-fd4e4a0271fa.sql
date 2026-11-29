CREATE OR REPLACE FUNCTION public.ph2_record_release_proof(_kind text, _channel text, _passed boolean, _details jsonb, _actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g public.ph_settings; v jsonb; lid uuid; bp jsonb; expected text;
BEGIN
 IF _kind NOT IN ('backup','restore','bundle','communication','pilot_dry_run','security') OR _passed IS NULL OR _actor IS NULL OR _details IS NULL THEN RAISE EXCEPTION 'Ungültiger Nachweis'; END IF;
 IF _kind IN ('bundle','communication','pilot_dry_run') AND (_channel IS NULL OR _channel NOT IN ('de','com')) THEN RAISE EXCEPTION 'Kanal fehlt'; END IF;
 IF _kind IN ('backup','restore','security') THEN _channel:=NULL; END IF;
 SELECT * INTO g FROM public.ph_settings WHERE key='ph2_activation' FOR UPDATE;
 expected:=ph_signal_private.ph2_release_context(_channel);
 IF _details->>'context' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Konfiguration hat sich während der Prüfung geändert; erneut prüfen'; END IF;
 IF _kind='restore' AND _passed THEN
   bp:=g.value->'backup_proof';
   IF _details->>'isolated' IS DISTINCT FROM 'true' OR _details->>'complete' IS DISTINCT FROM 'true' OR _details->>'manifest_verified' IS DISTINCT FROM 'true' OR _details->>'read_api_verified' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Isolierter vollständiger Wiederherstellungstest fehlt'; END IF;
   IF coalesce((g.value->>'backup_verified')::boolean,false) IS NOT TRUE OR bp->>'backup_id' IS DISTINCT FROM _details->>'backup_id' THEN RAISE EXCEPTION 'Wiederherstellung muss die geprüfte Sicherung verwenden'; END IF;
 END IF;
 IF _kind='communication' AND _passed AND NOT _details @> '{"connection_verified":true,"replay_verified":true,"emergency_verified":true,"api_compatible":true}'::jsonb THEN RAISE EXCEPTION 'Kommunikationsnachweis unvollständig'; END IF;
 IF _kind='pilot_dry_run' AND _passed AND (NOT _details @> '{"slug":"alix-alexion-ai","receiver_confirmed":true,"apex_only":true,"emergency_verified":true}'::jsonb
     OR NOT EXISTS(SELECT 1 FROM public.ph_products WHERE slug='alix-alexion-ai' AND id::text=_details->>'local_product_id' AND alix_product_id=_details->>'alix_product_id')) THEN RAISE EXCEPTION 'Empfängernachweis für Pilotgerät Alix Alexion AI fehlt'; END IF;
 IF _kind='security' AND _passed AND NOT _details @> '{"complete":true,"confirmed_high":0,"confirmed_critical":0}'::jsonb THEN RAISE EXCEPTION 'Sicherheitsprüfung unvollständig oder blockierend'; END IF;
 INSERT INTO public.ph_sync_log(channel_code,direction,operation,status,message,payload) VALUES(_channel,'internal','ph2_release_proof',CASE WHEN _passed THEN 'ok' ELSE 'error' END,'Release Control v1.1: '||_kind,_details||jsonb_build_object('kind',_kind,'passed',_passed,'requested_by',_actor,'checked_at',clock_timestamp())) RETURNING id INTO lid;
 IF _kind IN ('backup','restore') THEN
   v:=g.value||jsonb_build_object(_kind||'_verified',_passed,_kind||'_proof',jsonb_build_object('log_id',lid,'backup_id',_details->>'backup_id','at',clock_timestamp(),'by',_actor,'passed',_passed,'context',expected,'isolated',coalesce((_details->>'isolated')::boolean,false)),'revision',coalesce((g.value->>'revision')::integer,0)+1);
   IF _kind='backup' THEN v:=v||jsonb_build_object('restore_verified',false); END IF;
   UPDATE public.ph_settings SET value=v,updated_at=clock_timestamp(),updated_by=_actor WHERE id=g.id;
 END IF;
 RETURN jsonb_build_object('log_id',lid,'passed',_passed);
END $function$;

CREATE OR REPLACE FUNCTION ph_signal_private.ph2_require_release_matrix(_channel text, _pilot uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE k text; p jsonb; at_time timestamptz; log_channel text; ctx text; conn jsonb; conn_time timestamptz;
BEGIN
 FOR k IN SELECT unnest(ARRAY['backup','restore','bundle','communication','pilot_dry_run','security']) LOOP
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