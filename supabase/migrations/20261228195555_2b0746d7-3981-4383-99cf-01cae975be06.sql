DO $mig$
DECLARE v_def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='bank_invoice_preserve_booked_balance';
  IF position('NEW.return_debit_reopened := greatest(v_applied + v_step, 0);' in v_def) = 0 THEN RAISE EXCEPTION 'Erwartete Stelle fehlt.'; END IF;
  IF position('CASE WHEN v_rd > 0 THEN greatest(v_applied + v_step, 0) ELSE 0 END' in v_def) > 0 THEN RETURN; END IF;
  v_def := replace(v_def, 'NEW.return_debit_reopened := greatest(v_applied + v_step, 0);',
                          'NEW.return_debit_reopened := CASE WHEN v_rd > 0 THEN greatest(v_applied + v_step, 0) ELSE 0 END;');
  EXECUTE v_def;
END
$mig$;