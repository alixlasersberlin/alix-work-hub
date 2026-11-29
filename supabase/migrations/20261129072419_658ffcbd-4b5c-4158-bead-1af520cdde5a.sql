DO $do$
DECLARE d text; n text;
BEGIN
 d:=pg_get_functiondef('ph_signal_private.ph2_set_operating_mode_v10(text,text,uuid,text,integer)'::regprocedure);
 n:=replace(d,
  $o$IF NOT g.value @> '{"backup_verified":true,"restore_verified":true}'::jsonb THEN$o$,
  $r$IF NOT g.value @> '{"backup_verified":true}'::jsonb OR (NOT (_channel='de' AND _mode='pilot' AND EXISTS(SELECT 1 FROM public.ph_products WHERE id=selected AND slug='alix-alexion-ai')) AND NOT g.value @> '{"restore_verified":true}'::jsonb) THEN$r$);
 IF n=d THEN RAISE EXCEPTION 'Restore-Bedingung nicht gefunden'; END IF;
 EXECUTE n;
END $do$;