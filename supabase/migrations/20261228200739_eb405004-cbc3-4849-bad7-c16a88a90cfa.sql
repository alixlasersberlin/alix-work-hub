DO $mig$
DECLARE v_def text; v_new text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='bank_invoice_preserve_booked_balance';
  v_new := replace(v_def, 'IF TG_OP=''UPDATE'' AND v_applied > 0 AND NEW.synced_at IS DISTINCT FROM OLD.synced_at AND NEW.balance IS DISTINCT FROM OLD.balance THEN',
                          'IF TG_OP=''UPDATE'' AND (v_applied > 0 OR v_seen > 0) AND NEW.synced_at IS DISTINCT FROM OLD.synced_at AND NEW.balance IS DISTINCT FROM OLD.balance THEN');
  IF v_new = v_def THEN RAISE EXCEPTION 'Stelle 1 fehlt.'; END IF; v_def := v_new;
  -- Beim Anlegen (auch als erster Schritt eines Abgleichs) wird nichts geöffnet; das geschieht erst an der bestehenden Rechnung.
  v_new := replace(v_def, 'IF v_rd > 0 OR v_seen > 0 OR v_applied > 0 THEN', 'IF TG_OP=''UPDATE'' AND (v_rd > 0 OR v_seen > 0 OR v_applied > 0) THEN');
  IF v_new = v_def THEN RAISE EXCEPTION 'Stelle 2 fehlt.'; END IF;
  EXECUTE v_new;

  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='finance_dunning_claim';
  v_new := replace(v_def, 'IF v_last IS NULL THEN
      SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
       WHERE l.send_status IN (''sent'',''claimed'') AND l.sent_at > now() - interval ''24 hours''',
   'IF v_last IS NULL AND v_path <> ''op_light_sms'' THEN
      SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
       WHERE l.send_status IN (''sent'',''claimed'') AND l.sent_at > now() - interval ''24 hours''');
  IF v_new = v_def THEN RAISE EXCEPTION 'Stelle 3 fehlt.'; END IF;
  EXECUTE v_new;
END
$mig$;