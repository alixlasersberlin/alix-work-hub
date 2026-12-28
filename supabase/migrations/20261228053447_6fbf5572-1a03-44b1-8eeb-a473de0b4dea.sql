-- finance-safety-full-definitions
CREATE OR REPLACE FUNCTION public.fibu_light_bank_confirm(p_transaction_id uuid, p_allocations jsonb, p_overpay text DEFAULT 'guthaben'::text, p_source text DEFAULT 'vorschlag'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tx public.bank_transactions%ROWTYPE; v_existing numeric; v_sum numeric := 0;
  v_rest numeric; a jsonb; v_inv public.zoho_invoices%ROWTYPE; v_amt numeric; v_res jsonb;
  v_booked jsonb := '[]'::jsonb; v_first_customer text; v_first_name text; v_ref text; v_multi boolean;
BEGIN
  IF NOT public.can_use_fibu_light() THEN RAISE EXCEPTION 'Keine Berechtigung fuer FIBU LIGHT.'; END IF;
  IF p_allocations IS NULL OR jsonb_array_length(p_allocations) = 0 THEN
    RAISE EXCEPTION 'Keine Zuordnung uebergeben.';
  END IF;
  v_multi := jsonb_array_length(p_allocations) > 1;
  SELECT * INTO v_tx FROM public.bank_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bankumsatz nicht gefunden.'; END IF;
IF v_tx.tenant_id IS NULL OR NOT public.tenant_scope_id_ok(v_tx.tenant_id) OR v_tx.bank_account_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.bank_accounts b WHERE b.id=v_tx.bank_account_id AND b.active
 AND b.tenant_id=v_tx.tenant_id AND nullif(btrim(b.company_id),'') IS NOT NULL AND b.company_id=v_tx.company_id
 AND nullif(btrim(b.iban),'') IS NOT NULL AND upper(b.currency)=upper(v_tx.currency))
 OR v_tx.amount<=0 OR v_tx.is_duplicate OR v_tx.is_return_debit THEN
 RAISE EXCEPTION 'Bankkonto und Gesellschaft nicht eindeutig belegt.' USING ERRCODE='23514'; END IF;
IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations) e LEFT JOIN public.zoho_invoices i ON i.id=(e->>'invoice_id')::uuid
 WHERE i.id IS NULL OR i.tenant_id IS DISTINCT FROM v_tx.tenant_id OR upper(i.currency) IS DISTINCT FROM upper(v_tx.currency)
 OR coalesce((e->>'amount')::numeric,0)<=0) THEN
 RAISE EXCEPTION 'Fremde Gesellschaft, Währung oder ungültige Rechnung.' USING ERRCODE='23514'; END IF;
  SELECT coalesce(sum(al.allocated_amount),0) INTO v_existing
  FROM public.bank_transaction_allocations al
  WHERE al.bank_transaction_id = p_transaction_id AND al.reversal_of IS NULL;
  IF v_existing > 0.009 THEN
    INSERT INTO public.op_light_bank_audit (transaction_id, action, bank_amount, source, result, note)
    VALUES (p_transaction_id, 'abgewiesen', v_tx.amount, p_source, 'BUCHUNG ABGEWIESEN',
            'Banktransaktion bereits zugeordnet.');
    RAISE EXCEPTION 'BUCHUNG ABGEWIESEN: Banktransaktion bereits zugeordnet.';
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(p_allocations) LOOP
    v_sum := v_sum + round(coalesce((a->>'amount')::numeric, 0), 2);
  END LOOP;
  IF v_sum <= 0 THEN RAISE EXCEPTION 'Zuordnungsbetrag muss groesser als 0 sein.'; END IF;
  IF v_sum > round(coalesce(v_tx.amount,0),2) + 0.009 THEN
    RAISE EXCEPTION 'Die Summe der Zuordnungen (%) uebersteigt den Bankeingang (%).', v_sum, v_tx.amount;
  END IF;
  v_rest := round(coalesce(v_tx.amount,0) - v_sum, 2);
  IF v_rest > 0.009 AND coalesce(p_overpay,'guthaben') NOT IN ('guthaben','klaeren') THEN
    RAISE EXCEPTION 'Restbetrag % nicht entschieden.', v_rest;
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(p_allocations) LOOP
    SELECT * INTO v_inv FROM public.zoho_invoices WHERE id = (a->>'invoice_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Rechnung nicht gefunden.'; END IF;
    v_amt := round(coalesce((a->>'amount')::numeric,0), 2);
    IF v_first_customer IS NULL THEN v_first_customer := v_inv.customer_id; v_first_name := v_inv.customer_name; END IF;
    v_ref := left(concat_ws(' / ',
               coalesce(nullif(btrim(coalesce(v_tx.end_to_end_reference,'')),''),
                        nullif(btrim(coalesce(v_tx.bank_reference,'')),''),
                        nullif(left(btrim(coalesce(v_tx.purpose,'')), 40),''),
                        'BANK'),
               coalesce(v_inv.legal_invoice_number, v_inv.invoice_number, v_inv.id::text),
               left(p_transaction_id::text, 8)), 120);
    v_res := public.fibu_light_book_payment(
      v_inv.id, v_amt, coalesce(v_tx.value_date, v_tx.booking_date, current_date), 'Bank',
      v_ref, jsonb_build_object(
        'evidence', 'Bankzuordnung FIBU LIGHT · Transaktion ' || v_tx.id::text || ' · Referenz ' || v_ref,
        'request_id', md5('fibu-light-bank:' || v_tx.id::text || ':' || v_inv.id::text)::uuid,
        'currency', v_tx.currency, 'note', 'Bankzuordnung FIBU LIGHT · Transaktion ' || v_tx.id::text
      )::text, false);
    INSERT INTO public.bank_transaction_allocations
      (bank_transaction_id, invoice_id, invoice_number, allocation_type, allocated_amount, currency, note, created_by)
    VALUES (p_transaction_id, v_inv.id::text, coalesce(v_inv.legal_invoice_number, v_inv.invoice_number),
            'invoice', v_amt, coalesce(v_tx.currency,'EUR'), 'FIBU LIGHT', auth.uid());
    INSERT INTO public.op_light_bank_audit
      (transaction_id, action, invoice_id, invoice_number, customer_name, bank_amount, booked_amount,
       prev_balance, new_balance, matching_score, matching_reasons, source, result, note)
    VALUES (p_transaction_id, 'zugeordnet', v_inv.id, coalesce(v_inv.legal_invoice_number, v_inv.invoice_number),
            v_inv.customer_name, v_tx.amount, v_amt, v_inv.balance, (v_res->>'new_balance')::numeric,
            nullif(a->>'score','')::integer, a->'reasons', p_source, 'ZUGEORDNET',
            CASE WHEN v_multi THEN 'Sammelzahlung · Referenz ' || v_ref ELSE 'Referenz ' || v_ref END);
    v_booked := v_booked || jsonb_build_object('invoice_id', v_inv.id, 'amount', v_amt,
                                               'new_balance', (v_res->>'new_balance')::numeric);
  END LOOP;
  IF v_rest > 0.009 THEN
    INSERT INTO public.op_light_bank_credits (transaction_id, customer_id, customer_name, amount, currency, note, status)
    VALUES (p_transaction_id, v_first_customer, v_first_name, v_rest, coalesce(v_tx.currency,'EUR'),
            'Ueberzahlung aus Bankzuordnung', CASE WHEN p_overpay = 'klaeren' THEN 'klaerung' ELSE 'ungeklaert' END);
    INSERT INTO public.op_light_bank_audit (transaction_id, action, bank_amount, booked_amount, source, result, note)
    VALUES (p_transaction_id, 'ueberzahlung', v_tx.amount, v_rest, p_source, 'GUTHABEN OFFEN',
            'Restbetrag als ungeklaertes Kundenguthaben erfasst.');
  END IF;
  UPDATE public.bank_transactions
     SET status = 'allocated',
         matched_invoice_id = (p_allocations->0->>'invoice_id'),
         matching_score = coalesce(nullif(p_allocations->0->>'score','')::integer, matching_score, 0),
         updated_at = now()
   WHERE id = p_transaction_id;
  RETURN jsonb_build_object('transaction_id', p_transaction_id, 'allocated', v_sum,
                            'rest', v_rest, 'bookings', v_booked);
END; $function$;
CREATE OR REPLACE FUNCTION public.fibu_light_book_payment(p_invoice_id uuid, p_amount numeric, p_payment_date date, p_method text DEFAULT 'Bank'::text, p_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_full boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_inv public.zoho_invoices%ROWTYPE; v_amount numeric; v_balance numeric; v_tx uuid; v_evidence text; v_key uuid; v_prior jsonb; v_note jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.can_use_fibu_light() OR NOT EXISTS(SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND is_active AND account_status='active') THEN RAISE EXCEPTION 'Keine Berechtigung für manuelle Zahlungsbuchungen.' USING ERRCODE='42501'; END IF;
 BEGIN v_note:=p_note::jsonb; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Zahlungsnachweis erforderlich.'; END;
 v_evidence:=btrim(coalesce(v_note->>'evidence',''));
 IF length(v_evidence)<5 OR length(v_evidence)>2000 THEN RAISE EXCEPTION 'Zahlungsnachweis mit 5 bis 2000 Zeichen erforderlich.'; END IF;
 BEGIN v_key:=(v_note->>'request_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Ungültige Buchungskennung.'; END;
 IF v_key IS NULL THEN RAISE EXCEPTION 'Buchungskennung erforderlich.'; END IF;
 IF p_payment_date IS NULL OR p_payment_date>current_date THEN RAISE EXCEPTION 'Gültiges Zahlungsdatum bis heute erforderlich.'; END IF;
 IF p_method IS NULL OR p_method NOT IN ('Bank','Bar','Karte','Sonstige') THEN RAISE EXCEPTION 'Ungültige Zahlungsart.'; END IF;
 IF p_amount IS NULL OR p_amount<=0 OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<>round(p_amount,2) THEN RAISE EXCEPTION 'Positiver Zahlbetrag mit höchstens zwei Nachkommastellen erforderlich.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text||v_key::text,0));
 SELECT * INTO v_inv FROM public.zoho_invoices WHERE id=p_invoice_id FOR UPDATE;
 IF NOT FOUND OR NOT public.tenant_scope_id_ok(v_inv.tenant_id) THEN RAISE EXCEPTION 'Rechnung nicht zugänglich.' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(v_note->>'currency'),'') IS NULL OR upper(v_note->>'currency') IS DISTINCT FROM upper(v_inv.currency) THEN RAISE EXCEPTION 'Währung des Zahlungsnachweises stimmt nicht mit Rechnung überein.' USING ERRCODE='23514'; END IF;
 SELECT details INTO v_prior FROM public.audit_logs WHERE user_id=auth.uid() AND action='FIBU_LIGHT_PAYMENT' AND details->>'request_id'=v_key::text ORDER BY created_at DESC LIMIT 1;
 IF v_prior IS NOT NULL THEN
  IF v_prior->>'invoice_id' IS DISTINCT FROM p_invoice_id::text OR (v_prior->>'amount')::numeric IS DISTINCT FROM p_amount OR v_prior->>'payment_date' IS DISTINCT FROM p_payment_date::text OR v_prior->>'evidence' IS DISTINCT FROM v_evidence OR v_prior->>'method' IS DISTINCT FROM p_method THEN RAISE EXCEPTION 'Buchungskennung bereits für andere Zahlungsdaten verwendet.'; END IF;
  RETURN jsonb_build_object('transaction_id',v_prior->>'transaction_id','amount',v_prior->'amount','new_balance',v_prior->'new_balance','closed',(v_prior->>'new_balance')::numeric<=0.009,'already_processed',true);
 END IF;
 IF lower(coalesce(v_inv.status,'')) IN ('draft','entwurf','void','storniert','cancelled') THEN RAISE EXCEPTION 'Entwürfe und Stornos dürfen nicht bebucht werden.'; END IF;
 IF coalesce(v_inv.balance,0)<=0 THEN RAISE EXCEPTION 'Rechnung bereits ausgeglichen.'; END IF;
 v_amount:=round(p_amount,2);
 IF v_amount>v_inv.balance THEN RAISE EXCEPTION 'Zahlbetrag übersteigt offenen Betrag.'; END IF;
 IF p_full AND v_amount<>v_inv.balance THEN RAISE EXCEPTION 'Vollzahlung muss dem aktuellen offenen Betrag entsprechen.'; END IF;
 INSERT INTO public.finance_transactions(amount,currency,booking_date,reference,transaction_type,notes,tenant_id,accounting_region) VALUES(v_amount,coalesce(v_inv.currency,'EUR'),p_payment_date,coalesce(nullif(btrim(p_reference),''),coalesce(v_inv.legal_invoice_number,v_inv.invoice_number)),'Zahlung',concat_ws(' | ','FIBU LIGHT','Zahlungsart: '||p_method,'Rechnung: '||coalesce(v_inv.legal_invoice_number,v_inv.invoice_number),'Zahlungsnachweis: '||v_evidence,nullif(btrim(v_note->>'note'),'')),v_inv.tenant_id,v_inv.accounting_region) RETURNING id INTO v_tx;
 v_balance:=round(greatest(v_inv.balance-v_amount,0),2);
 UPDATE public.zoho_invoices SET balance=v_balance,payment_status=CASE WHEN v_balance<=0.009 THEN 'paid' ELSE 'partially_paid' END,last_payment_date=p_payment_date,status=CASE WHEN v_balance<=0.009 THEN 'paid' ELSE status END,updated_at=now() WHERE id=p_invoice_id RETURNING balance INTO v_balance;
 PERFORM public.log_audit_event('FIBU_LIGHT_PAYMENT','fibu-light',p_invoice_id::text,jsonb_build_object('invoice_id',v_inv.id,'invoice_number',coalesce(v_inv.legal_invoice_number,v_inv.invoice_number),'amount',v_amount,'method',p_method,'reference',p_reference,'payment_date',p_payment_date,'old_balance',v_inv.balance,'new_balance',v_balance,'transaction_id',v_tx,'evidence',v_evidence,'request_id',v_key),NULL,NULL);
 RETURN jsonb_build_object('transaction_id',v_tx,'amount',v_amount,'new_balance',v_balance,'closed',v_balance<=0.009);
END $function$;