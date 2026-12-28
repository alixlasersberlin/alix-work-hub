-- Verbatim live definitions (read 2026-12-28) used only by duplicate-allocation-correction-regression.py
CREATE OR REPLACE FUNCTION public.bank_invoice_balance_ceiling(p_total numeric, p_balance numeric, p_net_paid numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
 SELECT CASE WHEN coalesce(p_net_paid,0)>0 THEN round(least(greatest(coalesce(p_balance,0),0),greatest(coalesce(p_total,0)-p_net_paid,0)),2) ELSE p_balance END;
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.bank_allocation_amount_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE available numeric; used numeric;
BEGIN
 IF TG_OP='UPDATE' AND NEW.bank_transaction_id IS NOT DISTINCT FROM OLD.bank_transaction_id AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id AND NEW.allocated_amount IS NOT DISTINCT FROM OLD.allocated_amount AND NEW.allocation_type IS NOT DISTINCT FROM OLD.allocation_type THEN RETURN NEW; END IF;
 IF NEW.allocated_amount<=0 OR NEW.allocation_type NOT IN ('rechnung','invoice') THEN RETURN NEW; END IF;
 SELECT amount INTO available FROM public.bank_transactions WHERE id=NEW.bank_transaction_id FOR UPDATE;
 SELECT coalesce(sum(allocated_amount),0) INTO used FROM public.bank_transaction_allocations WHERE bank_transaction_id=NEW.bank_transaction_id AND id IS DISTINCT FROM NEW.id AND invoice_id IS NOT NULL AND allocation_type IN ('rechnung','invoice','gegenbuchung','ruecklastschrift');
 IF used+NEW.allocated_amount>available THEN RAISE EXCEPTION 'Zuordnungssumme übersteigt bestätigten Bankbetrag.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.bank_allocation_duplicate_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE existing_net numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.bank_transaction_id IS NOT DISTINCT FROM OLD.bank_transaction_id
       AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id
       AND NEW.allocated_amount IS NOT DISTINCT FROM OLD.allocated_amount
       AND NEW.allocation_type IS NOT DISTINCT FROM OLD.allocation_type THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.invoice_id IS NULL OR NEW.allocated_amount <= 0
     OR NEW.allocation_type IS NULL OR NEW.allocation_type NOT IN ('rechnung', 'invoice') THEN
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation') = 'repeatable read' THEN
    RAISE EXCEPTION 'Rechnungszuordnungen benötigen READ COMMITTED oder SERIALIZABLE.' USING ERRCODE = '25000';
  END IF;
  PERFORM id FROM public.bank_transactions WHERE id = NEW.bank_transaction_id FOR UPDATE;
  SELECT coalesce(sum(a.allocated_amount), 0) INTO existing_net
  FROM public.bank_transaction_allocations a
  WHERE a.bank_transaction_id = NEW.bank_transaction_id
    AND a.invoice_id = NEW.invoice_id
    AND a.id IS DISTINCT FROM NEW.id;
  IF existing_net > 0 THEN
    RAISE EXCEPTION 'Diese Bankbuchung ist der Rechnung bereits zugeordnet; zuerst Gegenbuchung prüfen.'
      USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.bank_invoice_refresh_allocated_balance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ids text[]; v_id text;
BEGIN
 IF TG_TABLE_NAME='bank_transactions' THEN
   IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.is_return_debit IS NOT DISTINCT FROM OLD.is_return_debit AND NEW.currency IS NOT DISTINCT FROM OLD.currency AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id THEN RETURN NULL; END IF;
   SELECT array_agg(DISTINCT invoice_id) INTO v_ids FROM public.bank_transaction_allocations WHERE bank_transaction_id=NEW.id AND invoice_id IS NOT NULL;
 ELSE
   IF TG_OP='INSERT' THEN v_ids:=ARRAY[NEW.invoice_id];
   ELSIF TG_OP='DELETE' THEN v_ids:=ARRAY[OLD.invoice_id];
   ELSE v_ids:=ARRAY[OLD.invoice_id,NEW.invoice_id]; END IF;
 END IF;
 FOR v_id IN SELECT DISTINCT unnest(v_ids) LOOP
   UPDATE public.zoho_invoices i SET balance=i.balance WHERE i.id::text=v_id;
   UPDATE public.zoho_recurring_invoices i SET balance=i.balance WHERE i.id::text=v_id;
   -- Mirror documents use the same source-scoped Zoho invoice identity, not invoice numbers.
   UPDATE public.zoho_invoices i SET balance=i.balance FROM public.zoho_recurring_invoices r WHERE r.id::text=v_id AND i.source_system=r.source_system AND i.zoho_invoice_id=r.zoho_invoice_id AND i.currency=r.currency AND i.tenant_id IS NOT DISTINCT FROM r.tenant_id;
   UPDATE public.zoho_recurring_invoices r SET balance=r.balance FROM public.zoho_invoices i WHERE i.id::text=v_id AND i.source_system=r.source_system AND i.zoho_invoice_id=r.zoho_invoice_id AND i.currency=r.currency AND i.tenant_id IS NOT DISTINCT FROM r.tenant_id;
 END LOOP;
 RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.bank_payment_scope_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE t public.bank_transactions%ROWTYPE; a public.bank_accounts%ROWTYPE; i record; n integer;
BEGIN
 IF TG_OP='UPDATE' AND NEW.bank_transaction_id IS NOT DISTINCT FROM OLD.bank_transaction_id
 AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id AND NEW.allocated_amount IS NOT DISTINCT FROM OLD.allocated_amount
 AND NEW.currency IS NOT DISTINCT FROM OLD.currency AND NEW.allocation_type IS NOT DISTINCT FROM OLD.allocation_type THEN RETURN NEW; END IF;
 IF NEW.allocated_amount<=0 OR NEW.allocation_type NOT IN ('invoice','rechnung') THEN RETURN NEW; END IF;
 SELECT * INTO t FROM public.bank_transactions WHERE id=NEW.bank_transaction_id FOR UPDATE;
 SELECT * INTO a FROM public.bank_accounts WHERE id=t.bank_account_id;
 IF t.id IS NULL OR a.id IS NULL OR NOT a.active OR t.tenant_id IS NULL OR a.tenant_id IS DISTINCT FROM t.tenant_id
 OR nullif(btrim(a.company_id),'') IS NULL OR a.company_id IS DISTINCT FROM t.company_id
 OR nullif(btrim(a.iban),'') IS NULL THEN RAISE EXCEPTION 'Bankkonto und Gesellschaft nicht eindeutig belegt.' USING ERRCODE='23514'; END IF;
 SELECT count(*) INTO n FROM (SELECT id FROM public.zoho_invoices WHERE id::text=NEW.invoice_id UNION ALL SELECT id FROM public.zoho_recurring_invoices WHERE id::text=NEW.invoice_id) s;
 IF n<>1 THEN RAISE EXCEPTION 'Rechnungsidentität nicht eindeutig.' USING ERRCODE='23514'; END IF;
 SELECT tenant_id,currency,status INTO i FROM (SELECT tenant_id,currency,status FROM public.zoho_invoices WHERE id::text=NEW.invoice_id UNION ALL SELECT tenant_id,currency,status FROM public.zoho_recurring_invoices WHERE id::text=NEW.invoice_id) s;
 IF i.tenant_id IS DISTINCT FROM t.tenant_id OR nullif(btrim(t.currency),'') IS NULL OR upper(i.currency) IS DISTINCT FROM upper(t.currency)
 OR upper(a.currency) IS DISTINCT FROM upper(t.currency) OR upper(NEW.currency) IS DISTINCT FROM upper(t.currency)
 OR lower(coalesce(i.status,'')) IN ('draft','entwurf','void','storniert','cancelled') OR t.is_return_debit OR t.is_duplicate
 OR t.amount<=0 OR NEW.allocated_amount>t.amount THEN RAISE EXCEPTION 'Gesellschaft, Währung oder Zahlungsnachweis unzulässig.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.gobd_payment_alloc_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_action text; v_rec jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN v_action := 'PAYMENT_ASSIGNED'; v_rec := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN v_action := 'PAYMENT_REASSIGNED'; v_rec := jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW));
  ELSE v_action := 'PAYMENT_UNASSIGNED'; v_rec := to_jsonb(OLD);
  END IF;
  INSERT INTO public.audit_logs(user_id, action, module, record_id, details)
  VALUES (auth.uid(), v_action, TG_TABLE_NAME, coalesce(NEW.id, OLD.id)::text, v_rec);
  RETURN coalesce(NEW, OLD);
END; $function$;

CREATE OR REPLACE FUNCTION public.bank_invoice_preserve_booked_balance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e record; r record; v_balance numeric; v_since timestamptz; v_net numeric; v_total numeric; v_overdue boolean;
BEGIN
 IF lower(coalesce(NEW.status,'')) IN ('draft','entwurf','void','storniert','cancelled') THEN RETURN NEW; END IF;

 -- Bestätigte Rücklastschriften haben Vorrang vor dem Zahlungsschutz:
 -- der zurückgebuchte Betrag gilt nie als bezahlt, auch ohne Gegenbuchung.
 BEGIN
   SELECT nullif(value,'')::timestamptz INTO v_since FROM public.app_settings WHERE key='bank_return_debit_reopen_since' LIMIT 1;
 EXCEPTION WHEN others THEN v_since := NULL;
 END;
 SELECT * INTO r FROM public.bank_invoice_return_debit_evidence(NEW.id,NEW.source_system,NEW.zoho_invoice_id,NEW.currency,NEW.tenant_id,coalesce(v_since,'infinity'::timestamptz));
 IF coalesce(r.rd_total,0) > 0 THEN
   v_total := coalesce(NEW.total,0);
   v_net := greatest(r.pos_paid - r.gegen - greatest(r.rl_reversed, r.rd_total), 0);
   v_balance := round(least(greatest(v_total - v_net, 0), v_total), 2);
   IF NEW.balance IS DISTINCT FROM v_balance THEN
     INSERT INTO public.audit_logs(user_id,action,module,record_id,details)
     VALUES(auth.uid(),'RETURN_DEBIT_BALANCE_REOPENED',TG_TABLE_NAME,NEW.id::text,jsonb_build_object('invoice_number',NEW.invoice_number,'incoming_balance',NEW.balance,'effective_balance',v_balance,'return_debit_total',r.rd_total,'booked_payments',r.pos_paid,'reversals',r.rl_reversed,'corrections',r.gegen));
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
     NEW.last_payment_date := CASE WHEN v_balance >= v_total - 0.009 THEN NULL ELSE r.last_paid END;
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
$function$;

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
  SELECT coalesce(sum(abs(a.allocated_amount)),0) AS s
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
$function$;
