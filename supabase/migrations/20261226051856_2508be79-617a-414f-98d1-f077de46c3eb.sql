CREATE OR REPLACE FUNCTION public.ea_prod_reserve_mail(p_invoice uuid, p_expected_version integer, p_recipient text, p_subject text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE inv public.zoho_invoices%ROWTYPE; c public.customers%ROWTYPE; st jsonb; f jsonb; v_source text; v_rows integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  IF p_invoice IS NULL OR p_expected_version IS NULL OR p_recipient IS NULL OR p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'EA_INVALID_INPUT'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('eanamnese:production'));
  IF NOT coalesce((public.ea_settings()->'invoices_enabled') = 'true'::jsonb, false) THEN RETURN jsonb_build_object('outcome','blocked','reason','INVOICES_SWITCH_OFF'); END IF;
  SELECT * INTO inv FROM public.zoho_invoices WHERE id = p_invoice;
  IF NOT FOUND OR inv.source_system <> 'internal' OR inv.raw_data->>'created_from' <> 'eanamnese' THEN RETURN jsonb_build_object('outcome','blocked','reason','INVOICE_NOT_FOUND'); END IF;
  IF inv.balance <= 0 OR inv.status IN ('void','cancelled','storniert') THEN RETURN jsonb_build_object('outcome','blocked','reason','INVOICE_NOT_OPEN'); END IF;
  SELECT payload INTO st FROM public.integration_logs WHERE source='eanamnese:production' AND event='contract' AND external_id=inv.raw_data->>'contract_id';
  IF NOT FOUND OR (st->>'version')::integer IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('outcome','blocked','reason','VERSION_CHANGED'); END IF;
  f := public.ea_prod_facts(st->>'customer_number');
  IF f->>'status' <> 'matched' OR f->>'customer_id' IS DISTINCT FROM inv.raw_data->>'customer_uuid' THEN RETURN jsonb_build_object('outcome','blocked','reason','CUSTOMER_CHANGED'); END IF;
  IF NOT coalesce((f->'invoices')::boolean,false) THEN RETURN jsonb_build_object('outcome','blocked','reason','CUSTOMER_NOT_RELEASED'); END IF;
  IF NOT coalesce((f->'domestic')::boolean,false) THEN RETURN jsonb_build_object('outcome','blocked','reason','TAX_REVIEW_REQUIRED'); END IF;
  SELECT * INTO c FROM public.customers WHERE id = (f->>'customer_id')::uuid;
  IF NOT coalesce((f->'recipient')::boolean,false) OR btrim(c.email) IS DISTINCT FROM p_recipient THEN RETURN jsonb_build_object('outcome','blocked','reason','RECIPIENT_CHANGED'); END IF;
  v_source := 'eanamnese-invoice-' || inv.id::text;
  INSERT INTO public.email_send_log(source_id,recipient_email,subject,template,status,source_system,metadata)
  VALUES(v_source,p_recipient,p_subject,'eanamnese-invoice','sending','internal',jsonb_build_object('invoice_id',inv.id,'invoice_number',inv.invoice_number,'contract_id',inv.raw_data->>'contract_id','billing_month',inv.raw_data->>'billing_month'))
  ON CONFLICT (source_id) WHERE template='eanamnese-invoice' DO UPDATE SET status='sending',recipient_email=EXCLUDED.recipient_email,subject=EXCLUDED.subject
    WHERE email_send_log.status='failed';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN jsonb_build_object('outcome',CASE WHEN v_rows=1 THEN 'reserved' ELSE 'already' END);
END $$;
REVOKE ALL ON FUNCTION public.ea_prod_reserve_mail(uuid,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ea_prod_reserve_mail(uuid,integer,text,text) TO service_role;