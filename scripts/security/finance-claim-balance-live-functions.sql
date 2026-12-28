-- Live definitions (28.12.2026) of the central dunning claim and the return-debit balance rule; used by finance-claim-balance-regression.py.
CREATE OR REPLACE FUNCTION public.bank_invoice_balance_ceiling(p_total numeric, p_balance numeric, p_net_paid numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
 SELECT CASE WHEN coalesce(p_net_paid,0)>0 THEN round(least(greatest(coalesce(p_balance,0),0),greatest(coalesce(p_total,0)-p_net_paid,0)),2) ELSE p_balance END;
$function$
;
--ENDFN public.bank_invoice_balance_ceiling
CREATE OR REPLACE FUNCTION public.bank_invoice_booked_evidence(p_id uuid, p_source text, p_external text, p_currency text, p_tenant uuid)
 RETURNS TABLE(net_paid numeric, last_paid date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 WITH ids AS (
 SELECT i.id FROM public.zoho_invoices i WHERE i.id=p_id OR (p_external IS NOT NULL AND i.source_system=p_source AND i.zoho_invoice_id=p_external AND i.currency=p_currency AND i.tenant_id IS NOT DISTINCT FROM p_tenant)
 UNION
 SELECT i.id FROM public.zoho_recurring_invoices i WHERE i.id=p_id OR (p_external IS NOT NULL AND i.source_system=p_source AND i.zoho_invoice_id=p_external AND i.currency=p_currency AND i.tenant_id IS NOT DISTINCT FROM p_tenant)
 )
 SELECT coalesce(sum(a.allocated_amount),0),max(b.booking_date) FILTER(WHERE a.allocated_amount>0 AND a.allocation_type IN ('rechnung','invoice'))
 FROM ids JOIN public.bank_transaction_allocations a ON a.invoice_id=ids.id::text
 JOIN public.bank_transactions b ON b.id=a.bank_transaction_id
 WHERE a.allocation_type IN ('rechnung','invoice','gegenbuchung','ruecklastschrift')
 AND b.status IN ('verbucht','allocated') AND NOT coalesce(b.is_return_debit,false)
 AND a.currency=p_currency AND b.currency=p_currency
 AND (b.tenant_id IS NULL OR p_tenant IS NULL OR b.tenant_id=p_tenant);
$function$
;
--ENDFN public.bank_invoice_booked_evidence
CREATE OR REPLACE FUNCTION public.bank_invoice_preserve_booked_balance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e record; r record; v_balance numeric; v_since timestamptz; v_total numeric; v_overdue boolean;
        v_seen numeric := 0; v_applied numeric := 0; v_rd numeric; v_base numeric; v_want numeric; v_step numeric := 0; v_bank numeric; v_sync boolean := false;
BEGIN
 -- Einmalige Übernahme des Bestands: Merkfelder setzen, ohne Salden zu berühren.
 IF coalesce(current_setting('alix.return_debit_backfill', true),'') = 'on' THEN RETURN NEW; END IF;
 -- Die Merkfelder gehören allein diesem Trigger; Werte aus Anfragen werden verworfen.
 IF TG_OP='UPDATE' THEN v_seen := coalesce(OLD.return_debit_seen,0); v_applied := coalesce(OLD.return_debit_reopened,0); END IF;
 NEW.return_debit_seen := v_seen; NEW.return_debit_reopened := v_applied;
 IF lower(coalesce(NEW.status,'')) IN ('draft','entwurf','void','storniert','cancelled') THEN RETURN NEW; END IF;

 BEGIN
   SELECT nullif(value,'')::timestamptz INTO v_since FROM public.app_settings WHERE key='bank_return_debit_reopen_since' LIMIT 1;
 EXCEPTION WHEN others THEN v_since := NULL;
 END;
 SELECT * INTO r FROM public.bank_invoice_return_debit_evidence(NEW.id,NEW.source_system,NEW.zoho_invoice_id,NEW.currency,NEW.tenant_id,coalesce(v_since,'infinity'::timestamptz));
 v_rd := coalesce(r.rd_total,0);

 -- Bestätigte Rücklastschrift: nur der zurückgebuchte Hauptbetrag wird einmalig neutralisiert.
 -- Alle übrigen Zahlungen (auch außerhalb der Bank), Teilzahlungen und Korrekturen bleiben im Saldo erhalten.
 IF TG_OP='UPDATE' AND (v_rd > 0 OR v_seen > 0 OR v_applied > 0) THEN
   v_total := coalesce(NEW.total,0);
   v_base := greatest(coalesce(NEW.balance,0),0);
   -- Ein Abgleich aus dem Quellsystem kennt die Rücklastschrift nicht und darf sie nicht überschreiben.
   IF TG_OP='UPDATE' AND (v_applied > 0 OR v_seen > 0) AND NEW.synced_at IS DISTINCT FROM OLD.synced_at AND NEW.balance IS DISTINCT FROM OLD.balance THEN
     v_sync := true; v_base := greatest(coalesce(OLD.balance,0),0);
   END IF;
   v_want := v_rd - v_seen;
   IF v_want > 0 THEN v_step := least(v_want, greatest(v_total - v_base,0));
   ELSIF v_want < 0 THEN v_step := -least(-v_want, v_applied, v_base);
   END IF;
   -- Über die Bank belegte, nicht zurückgebuchte Zahlungen begrenzen den offenen Betrag weiterhin nach oben.
   v_bank := greatest(coalesce(r.pos_paid,0) - coalesce(r.gegen,0) - greatest(coalesce(r.rl_reversed,0), v_rd), 0);
   v_balance := round(least(greatest(v_base + v_step,0), greatest(v_total - v_bank,0), v_total),2);
   NEW.return_debit_seen := v_rd;
   NEW.return_debit_reopened := CASE WHEN v_rd > 0 THEN greatest(v_applied + v_step, 0) ELSE 0 END;
   IF NEW.balance IS DISTINCT FROM v_balance OR v_step <> 0 THEN
     INSERT INTO public.audit_logs(user_id,action,module,record_id,details)
     VALUES(auth.uid(),'RETURN_DEBIT_BALANCE_REOPENED',TG_TABLE_NAME,NEW.id::text,jsonb_build_object('invoice_number',NEW.invoice_number,'incoming_balance',NEW.balance,'base_balance',v_base,'effective_balance',v_balance,'return_debit_total',v_rd,'step',v_step,'reopened_total',NEW.return_debit_reopened,'source_sync_ignored',v_sync,'booked_payments',r.pos_paid,'reversals',r.rl_reversed,'corrections',r.gegen));
   END IF;
   NEW.balance := v_balance;
   IF v_balance <= 0.009 THEN
     NEW.payment_status := 'paid'; NEW.status := 'paid';
     NEW.last_payment_date := greatest(NEW.last_payment_date, r.last_paid);
   ELSE
     v_overdue := NEW.due_date IS NOT NULL AND NEW.due_date < current_date;
     IF coalesce(NEW.payment_status,'') NOT IN ('Anwalt','Inkasso Intern') THEN
       NEW.payment_status := CASE WHEN v_balance >= v_total - 0.009 THEN (CASE WHEN v_overdue THEN 'Überfällig' ELSE 'Offen' END) ELSE 'Teilweise bezahlt' END;
     END IF;
     IF NEW.status IS NULL OR lower(NEW.status) IN ('paid','open','offen','sent','overdue','partially_paid') THEN
       NEW.status := CASE WHEN v_overdue THEN 'overdue' ELSE 'sent' END;
     END IF;
     NEW.last_payment_date := CASE WHEN v_balance >= v_total - 0.009 THEN NULL ELSE coalesce(r.last_paid, NEW.last_payment_date) END;
   END IF;
   RETURN NEW;
 END IF;

 SELECT * INTO e FROM public.bank_invoice_booked_evidence(NEW.id,NEW.source_system,NEW.zoho_invoice_id,NEW.currency,NEW.tenant_id);
 IF e.net_paid<=0 THEN RETURN NEW; END IF;
 v_balance:=public.bank_invoice_balance_ceiling(NEW.total,NEW.balance,e.net_paid);
 IF NEW.balance IS DISTINCT FROM v_balance THEN
   INSERT INTO public.audit_logs(user_id,action,module,record_id,details)
   VALUES(auth.uid(),'BANK_PAYMENT_BALANCE_RECONCILED',TG_TABLE_NAME,NEW.id::text,jsonb_build_object('invoice_number',NEW.invoice_number,'incoming_balance',NEW.balance,'effective_balance',v_balance,'booked_net_paid',e.net_paid));
 END IF;
 NEW.balance:=v_balance;
 NEW.payment_status:=CASE WHEN v_balance<=0.009 THEN 'paid' ELSE 'partially_paid' END;
 IF v_balance<=0.009 THEN NEW.status:='paid'; END IF;
 NEW.last_payment_date:=greatest(NEW.last_payment_date,e.last_paid);
 RETURN NEW;
END;
$function$
;
--ENDFN public.bank_invoice_preserve_booked_balance
CREATE OR REPLACE FUNCTION public.bank_invoice_return_debit_evidence(p_id uuid, p_source text, p_external text, p_currency text, p_tenant uuid, p_since timestamp with time zone)
 RETURNS TABLE(rd_total numeric, rl_reversed numeric, pos_paid numeric, gegen numeric, last_paid date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 WITH ids AS (
  SELECT i.id FROM public.zoho_invoices i WHERE i.id=p_id OR (p_external IS NOT NULL AND i.source_system=p_source AND i.zoho_invoice_id=p_external AND i.currency=p_currency AND i.tenant_id IS NOT DISTINCT FROM p_tenant)
  UNION
  SELECT i.id FROM public.zoho_recurring_invoices i WHERE i.id=p_id OR (p_external IS NOT NULL AND i.source_system=p_source AND i.zoho_invoice_id=p_external AND i.currency=p_currency AND i.tenant_id IS NOT DISTINCT FROM p_tenant)
 ), rd AS (
  SELECT coalesce(sum(least(abs(a.allocated_amount),
           coalesce((SELECT abs(o.allocated_amount) FROM public.bank_transaction_allocations o WHERE o.id=a.original_payment_allocation_id), abs(a.allocated_amount)))),0) AS s
  FROM ids JOIN public.bank_return_debit_allocations a ON a.invoice_id=ids.id::text
  JOIN public.bank_return_debits r ON r.id=a.return_debit_id
  WHERE r.confirmed_at IS NOT NULL AND r.confirmed_at >= p_since
    AND coalesce(r.status,'') NOT IN ('storniert','doppelt','bankfehler')
    AND coalesce(r.currency,p_currency)=p_currency
 ), al AS (
  SELECT
   coalesce(sum(a.allocated_amount) FILTER (WHERE a.allocation_type IN ('rechnung','invoice')),0) AS pos,
   coalesce(-sum(a.allocated_amount) FILTER (WHERE a.allocation_type='gegenbuchung'),0) AS geg,
   coalesce(-sum(a.allocated_amount) FILTER (WHERE a.allocation_type='ruecklastschrift'),0) AS rl,
   max(b.booking_date) FILTER (WHERE a.allocated_amount>0 AND a.allocation_type IN ('rechnung','invoice')) AS lp
  FROM ids JOIN public.bank_transaction_allocations a ON a.invoice_id=ids.id::text
  JOIN public.bank_transactions b ON b.id=a.bank_transaction_id
  WHERE a.allocation_type IN ('rechnung','invoice','gegenbuchung','ruecklastschrift')
    AND b.status IN ('verbucht','allocated') AND NOT coalesce(b.is_return_debit,false)
    AND a.currency=p_currency AND b.currency=p_currency
    AND (b.tenant_id IS NULL OR p_tenant IS NULL OR b.tenant_id=p_tenant)
 )
 SELECT rd.s, al.rl, al.pos, al.geg, al.lp FROM rd, al;
$function$
;
--ENDFN public.bank_invoice_return_debit_evidence
CREATE OR REPLACE FUNCTION fibu_due_date_private.fibu_light_claim_dunning(p_invoice_id uuid, p_level smallint, p_recipient text, p_subject text, p_message text DEFAULT NULL::text, p_open_amount numeric DEFAULT NULL::numeric, p_track_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_inv public.zoho_invoices%ROWTYPE; v_id uuid; v_hours numeric; v_last timestamptz; v_case record;
        v_tokens text[]; v_tok text;
BEGIN
  IF NOT public.can_use_fibu_light() THEN RAISE EXCEPTION 'Keine Berechtigung fuer FIBU LIGHT.'; END IF;
  IF p_level IS NULL OR p_level < 1 OR p_level > 4 OR nullif(btrim(p_recipient),'') IS NULL THEN RAISE EXCEPTION 'Mahnstufe oder Empfaenger fehlt.'; END IF;
  SELECT * INTO v_inv FROM public.zoho_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rechnung nicht gefunden.'; END IF;
  IF lower(coalesce(v_inv.status,'')) IN ('draft','entwurf','void','storniert','cancelled') THEN RETURN jsonb_build_object('claimed', false, 'reason', 'invalid'); END IF;
  IF coalesce(v_inv.balance,0) <= 0.009 THEN RETURN jsonb_build_object('claimed', false, 'reason', 'paid'); END IF;
  IF v_inv.handed_over_to IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'handed_over'); END IF;
  SELECT ce.action, ce.pause_until INTO v_case FROM public.op_light_case_events ce WHERE ce.invoice_id = p_invoice_id ORDER BY ce.created_at DESC LIMIT 1;
  IF FOUND AND v_case.action = 'set' AND (v_case.pause_until IS NULL OR v_case.pause_until >= current_date) THEN RETURN jsonb_build_object('claimed', false, 'reason', 'case_active'); END IF;
  IF public.bank_invoice_review_hold(ARRAY[p_invoice_id::text], ARRAY[v_inv.invoice_number, v_inv.legal_invoice_number]) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold'); END IF;
  IF EXISTS (SELECT 1 FROM public.op_light_installment_plans pl WHERE pl.invoice_id = p_invoice_id AND pl.status = 'active'
              AND coalesce((SELECT sum(it.amount) FROM public.op_light_installments it WHERE it.plan_id = pl.id AND it.due_date < current_date), 0)
                  <= coalesce(pl.total_amount, 0) - coalesce(v_inv.balance, 0) + 0.01)
  THEN RETURN jsonb_build_object('claimed', false, 'reason', 'plan_active'); END IF;
  v_tokens := public.finance_dunning_invoice_tokens(ARRAY[p_invoice_id::text], ARRAY[v_inv.invoice_number, v_inv.legal_invoice_number]);
  FOREACH v_tok IN ARRAY v_tokens LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_tok, 4713));
  END LOOP;
  -- Anderer Mahnweg in den letzten 24 Stunden (die eigene SMS-Bindung zählt über das eigene Protokoll).
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance'
     AND a.created_at > now() - interval '24 hours'
     AND public.finance_dunning_path(a.details->>'scope') IS DISTINCT FROM 'op_light_sms'
     AND a.details->'invoice_tokens' ?| v_tokens
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'other_path', 'last_at', v_last, 'interval_hours', 24); END IF;
  v_last := NULL;
  BEGIN
    SELECT nullif(value,'')::numeric INTO v_hours FROM public.app_settings WHERE key = 'op_light_dunning_min_interval_hours' LIMIT 1;
  EXCEPTION WHEN others THEN v_hours := NULL;
  END;
  v_hours := greatest(coalesce(v_hours, 24), 1);
  -- Dieselbe Stufe: weder per E-Mail noch per SMS ein zweites Mal im Mindestabstand.
  SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
   WHERE l.invoice_id = p_invoice_id AND l.level = p_level AND l.send_status IN ('sent','claimed')
     AND l.sent_at > now() - make_interval(secs => v_hours * 3600);
  IF v_last IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours); END IF;
  INSERT INTO public.op_light_dunning_log (invoice_id, invoice_number, customer_name, recipient_email, level, subject, message, template, open_amount, due_date, send_status, track_token)
  VALUES (p_invoice_id, coalesce(v_inv.legal_invoice_number, v_inv.invoice_number), v_inv.customer_name, btrim(p_recipient), p_level, p_subject, p_message, 'finance-reminder',
          coalesce(p_open_amount, v_inv.balance), v_inv.due_date, 'claimed', p_track_token)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'op-light-dunning-' || v_id::text);
END;
$function$
;
--ENDFN fibu_due_date_private.fibu_light_claim_dunning
CREATE OR REPLACE FUNCTION fibu_due_date_private.fibu_light_finish_dunning(p_claim_id uuid, p_send_status text, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_row public.op_light_dunning_log%ROWTYPE;
BEGIN
  IF NOT public.can_use_fibu_light() THEN RAISE EXCEPTION 'Keine Berechtigung fuer FIBU LIGHT.'; END IF;
  IF p_send_status NOT IN ('sent','failed') THEN RAISE EXCEPTION 'Unzulaessiger Versandstatus.'; END IF;
  UPDATE public.op_light_dunning_log l SET send_status = p_send_status, error_message = left(p_error, 500), sent_at = now()
   WHERE l.id = p_claim_id AND l.send_status = 'claimed' AND l.sent_by IS NOT DISTINCT FROM auth.uid()
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.log_audit_event('FIBU_LIGHT_DUNNING', 'fibu-light', v_row.invoice_id::text,
    jsonb_build_object('level', v_row.level, 'recipient', v_row.recipient_email, 'status', p_send_status, 'invoice_number', v_row.invoice_number, 'claim_id', v_row.id), NULL, NULL);
  RETURN true;
END;
$function$
;
--ENDFN fibu_due_date_private.fibu_light_finish_dunning
CREATE OR REPLACE FUNCTION public.finance_dunning_claim(p_scope text, p_record text, p_level text, p_channel text, p_automatic boolean, p_actor uuid DEFAULT NULL::uuid, p_invoice_ids text[] DEFAULT NULL::text[], p_invoice_numbers text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_key text; v_hours numeric; v_last timestamptz; v_id uuid; v_tokens text[]; v_tok text;
        v_path text; v_level text; v_record text; v_ids text[] := p_invoice_ids; v_skip uuid; v_log public.op_light_dunning_log%ROWTYPE;
BEGIN
  IF nullif(btrim(p_scope),'') IS NULL OR nullif(btrim(p_record),'') IS NULL OR nullif(btrim(p_level),'') IS NULL
     OR p_channel NOT IN ('email','sms','whatsapp','letter') OR p_automatic IS NULL
     OR position('|' in p_scope || p_record || p_level) > 0 THEN
    RAISE EXCEPTION 'Mahnreservierung unvollstaendig.';
  END IF;
  v_path := public.finance_dunning_path(p_scope); v_level := lower(btrim(p_level)); v_record := btrim(p_record);

  -- SMS aus „Offene Posten Light“: gilt nur zusammen mit der dort gerade angelegten, noch offenen Reservierung.
  IF v_path = 'op_light_sms' THEN
    BEGIN v_skip := v_record::uuid; EXCEPTION WHEN others THEN RETURN jsonb_build_object('claimed', false, 'reason', 'no_reservation'); END;
    SELECT * INTO v_log FROM public.op_light_dunning_log WHERE id = v_skip FOR UPDATE;
    IF NOT FOUND OR v_log.send_status <> 'claimed' OR position('@' in coalesce(v_log.recipient_email,'')) > 0
       OR v_log.sent_at < now() - interval '15 minutes' OR v_log.level::text <> v_level
       OR (p_actor IS NOT NULL AND v_log.sent_by IS DISTINCT FROM p_actor)
       OR NOT (lower(v_log.invoice_id::text) = ANY (SELECT lower(btrim(x)) FROM unnest(coalesce(p_invoice_ids,'{}'::text[])) x)) THEN
      RETURN jsonb_build_object('claimed', false, 'reason', 'no_reservation');
    END IF;
    v_ids := ARRAY[v_log.invoice_id::text];
  END IF;

  IF public.bank_invoice_review_hold(v_ids, p_invoice_numbers) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold');
  END IF;
  v_tokens := public.finance_dunning_invoice_tokens(v_ids, p_invoice_numbers);
  FOREACH v_tok IN ARRAY v_tokens LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_tok, 4713));
  END LOOP;
  -- Eine Sperre je Forderung, unabhängig vom Kanal: gleichzeitige Anfragen laufen nacheinander.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_path || '|' || v_record, 4711));

  -- Wegübergreifende Sperre: dieselbe Rechnung höchstens über einen Mahnweg je 24 Stunden.
  IF cardinality(v_tokens) > 0 THEN
    SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
     WHERE a.action = 'dunning_claim' AND a.module = 'finance'
       AND a.created_at > now() - interval '24 hours'
       AND public.finance_dunning_path(a.details->>'scope') IS DISTINCT FROM v_path
       AND a.details->'invoice_tokens' ?| v_tokens
       AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                        AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
    IF v_last IS NULL AND v_path <> 'op_light_sms' THEN
      SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
       WHERE l.send_status IN ('sent','claimed') AND l.sent_at > now() - interval '24 hours'
         AND l.id IS DISTINCT FROM v_skip
         AND ('id:' || lower(l.invoice_id::text) = ANY (v_tokens) OR upper(btrim(l.invoice_number)) = ANY (v_tokens));
    END IF;
    IF v_last IS NOT NULL THEN
      RETURN jsonb_build_object('claimed', false, 'reason', 'other_path', 'last_at', v_last, 'interval_hours', 24);
    END IF;
  END IF;

  BEGIN
    SELECT nullif(value,'')::numeric INTO v_hours FROM public.app_settings
     WHERE key = CASE WHEN p_automatic THEN 'dunning_auto_min_interval_hours' ELSE 'op_light_dunning_min_interval_hours' END LIMIT 1;
  EXCEPTION WHEN others THEN v_hours := NULL;
  END;
  v_hours := greatest(coalesce(v_hours, CASE WHEN p_automatic THEN 168 ELSE 24 END), 1);

  -- Dieselbe Mahnstufe derselben Forderung: kein zweiter Versand im Mindestabstand – gleich über welchen Kanal oder Weg.
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance'
     AND a.created_at > now() - make_interval(secs => v_hours * 3600)
     AND lower(btrim(a.details->>'level')) = v_level
     AND ((public.finance_dunning_path(a.details->>'scope') = v_path AND btrim(a.details->>'record') = v_record)
          OR (cardinality(v_tokens) > 0 AND a.details->'invoice_tokens' ?| v_tokens))
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NULL AND cardinality(v_tokens) > 0 THEN
    SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
     WHERE l.send_status IN ('sent','claimed') AND l.sent_at > now() - make_interval(secs => v_hours * 3600)
       AND l.id IS DISTINCT FROM v_skip AND l.level::text = v_level
       AND ('id:' || lower(l.invoice_id::text) = ANY (v_tokens) OR upper(btrim(l.invoice_number)) = ANY (v_tokens));
  END IF;
  IF v_last IS NOT NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours);
  END IF;

  v_key := btrim(p_scope) || '|' || v_record || '|' || btrim(p_level) || '|' || p_channel;
  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  VALUES (p_actor, 'dunning_claim', 'finance', v_key,
          jsonb_build_object('scope', btrim(p_scope), 'record', v_record, 'level', btrim(p_level), 'channel', p_channel,
                             'automatic', p_automatic, 'interval_hours', v_hours, 'invoice_tokens', to_jsonb(v_tokens)))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'dunning-' || v_id::text);
END;
$function$
;
--ENDFN public.finance_dunning_claim
CREATE OR REPLACE FUNCTION public.finance_dunning_finish(p_claim_id uuid, p_status text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF p_status NOT IN ('sent','failed') THEN RAISE EXCEPTION 'Unzulaessiger Versandstatus.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_claim_id::text, 4712));
  IF NOT EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.id = p_claim_id AND a.action = 'dunning_claim' AND a.module = 'finance')
     OR EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance' AND r.record_id = p_claim_id::text)
  THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  VALUES (NULL, 'dunning_claim_result', 'finance', p_claim_id::text, jsonb_build_object('status', p_status));
  RETURN true;
END;
$function$
;
--ENDFN public.finance_dunning_finish
CREATE OR REPLACE FUNCTION public.finance_dunning_invoice_tokens(p_invoice_ids text[], p_invoice_numbers text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH ids AS (SELECT DISTINCT lower(btrim(x)) v FROM unnest(coalesce(p_invoice_ids, '{}'::text[])) x WHERE nullif(btrim(x), '') IS NOT NULL),
       nums AS (SELECT DISTINCT btrim(x) v FROM unnest(coalesce(p_invoice_numbers, '{}'::text[])) x WHERE nullif(btrim(x), '') IS NOT NULL),
       z AS (
         SELECT zi.id, zi.invoice_number, zi.legal_invoice_number FROM public.zoho_invoices zi
          WHERE zi.id IN (SELECT v::uuid FROM ids WHERE v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
         UNION
         SELECT zi.id, zi.invoice_number, zi.legal_invoice_number FROM public.zoho_invoices zi WHERE zi.invoice_number IN (SELECT v FROM nums)
         UNION
         SELECT zi.id, zi.invoice_number, zi.legal_invoice_number FROM public.zoho_invoices zi WHERE zi.legal_invoice_number IN (SELECT v FROM nums)
       ),
       t AS (
         SELECT 'id:' || v AS tok FROM ids
         UNION SELECT upper(v) FROM nums
         UNION SELECT 'id:' || lower(id::text) FROM z
         UNION SELECT upper(btrim(invoice_number)) FROM z WHERE nullif(btrim(invoice_number), '') IS NOT NULL
         UNION SELECT upper(btrim(legal_invoice_number)) FROM z WHERE nullif(btrim(legal_invoice_number), '') IS NOT NULL
       )
  SELECT coalesce(array_agg(tok ORDER BY tok), '{}'::text[]) FROM t;
$function$
;
--ENDFN public.finance_dunning_invoice_tokens
CREATE OR REPLACE FUNCTION public.finance_dunning_path(p_scope text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$ SELECT CASE WHEN btrim(p_scope) IN ('return_debit', 'return_debit_mail') THEN 'return_debit' ELSE btrim(p_scope) END $function$
;
--ENDFN public.finance_dunning_path
