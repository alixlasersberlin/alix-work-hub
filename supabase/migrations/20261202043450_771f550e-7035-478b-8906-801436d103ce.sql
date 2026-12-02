ALTER TABLE public.zoho_recurring_profiles
  ADD COLUMN IF NOT EXISTS document_type text NOT NULL DEFAULT 'ratenabrechnung';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='zoho_recurring_profiles_document_type_chk') THEN
    ALTER TABLE public.zoho_recurring_profiles
      ADD CONSTRAINT zoho_recurring_profiles_document_type_chk CHECK (document_type IN ('ratenabrechnung','rechnung_mwst'));
  END IF;
END $$;

UPDATE public.zoho_recurring_profiles SET document_type='rechnung_mwst'
WHERE id='e4aca6a4-392e-4af8-b229-40f7a363a896' AND company_name='S.Tetik GmbH';

CREATE UNIQUE INDEX IF NOT EXISTS email_send_log_monatslauf_once
  ON public.email_send_log (source_id) WHERE template = 'monatslauf';

CREATE OR REPLACE FUNCTION public.monatslauf_claim(p_profile uuid, p_run_date date, p_run uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  p public.zoho_recurring_profiles%ROWTYPE;
  inv public.zoho_invoices%ROWTYPE;
  c public.customers%ROWTYPE;
  v_key text := 'ml-' || p_profile::text || '-' || p_run_date::text;
  v_src text; v_tenant uuid; v_num text; v_seq integer; v_period text;
  v_gross numeric; v_net numeric; v_tax numeric; v_next date; v_ref text; v_name text;
  v_mwst boolean; v_step integer; v_mail text; v_status text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM public.zoho_recurring_profiles WHERE id = p_profile FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('skipped', 'not_found'); END IF;
  v_src := CASE WHEN p.source_system = 'zoho_eu_1' THEN 'zoho_eu_1' ELSE 'internal' END;

  SELECT * INTO inv FROM public.zoho_invoices WHERE source_system = v_src AND zoho_invoice_id = v_key;
  IF FOUND THEN
    RETURN jsonb_build_object('existing', true, 'invoice_id', inv.id, 'number', inv.invoice_number);
  END IF;

  IF p.source_system NOT IN ('zoho_eu_1','internal','manual') THEN RETURN jsonb_build_object('skipped','scope'); END IF;
  IF lower(coalesce(p.status,'')) <> 'active' THEN RETURN jsonb_build_object('skipped','inactive'); END IF;
  IF p.next_invoice_date IS DISTINCT FROM p_run_date THEN RETURN jsonb_build_object('skipped','not_due'); END IF;
  IF coalesce(p.total,0) <= 0 THEN RETURN jsonb_build_object('skipped','amount'); END IF;
  IF lower(coalesce(p.recurrence_frequency,'months')) NOT LIKE 'month%' THEN RETURN jsonb_build_object('skipped','frequency'); END IF;
  v_step := greatest(1, coalesce(p.repeat_every, 1));

  IF p.source_system = 'zoho_eu_1' THEN
    SELECT * INTO c FROM public.customers WHERE source_system = 'zoho_eu_1' AND external_customer_id = p.customer_id
    ORDER BY updated_at DESC NULLS LAST LIMIT 1;
  ELSE
    SELECT * INTO c FROM public.customers WHERE id::text = p.customer_id LIMIT 1;
  END IF;

  v_ref := coalesce(nullif(btrim(p.reference_number),''), nullif(btrim(p.recurrence_name),''), p.zoho_recurring_invoice_id);
  v_name := coalesce(nullif(btrim(c.company_name),''), nullif(btrim(p.company_name),''), nullif(btrim(c.contact_name),''), p.customer_name);
  v_mail := coalesce(nullif(btrim(c.email),''), nullif(btrim(p.email),''));
  v_gross := round(p.total, 2);
  v_mwst := p.document_type = 'rechnung_mwst';
  IF v_mwst THEN v_net := round(v_gross / 1.19, 2); v_tax := v_gross - v_net;
  ELSE v_net := v_gross; v_tax := 0; END IF;
  SELECT id INTO v_tenant FROM public.tenants WHERE code = 'DE' AND is_active LIMIT 1;

  INSERT INTO public.zoho_invoices(source_system, zoho_invoice_id, invoice_number, reference_number, customer_id,
    customer_name, billing_address, city, invoice_date, due_date, currency, total, balance, status, payment_status,
    tenant_id, accounting_region, raw_data)
  VALUES (v_src, v_key, NULL, v_ref, p.customer_id, v_name, c.billing_address, c.billing_address->>'city',
    p_run_date, p_run_date, coalesce(p.currency,'EUR'), v_gross, v_gross, 'draft', 'Offen', v_tenant, 'EU',
    jsonb_build_object(
      'created_from','monatslauf', 'profile_id', p.id, 'run_id', p_run, 'run_date', p_run_date,
      'document_type', p.document_type, 'terms', 'Alix Sofort', 'contract_reference', v_ref,
      'recipient', v_mail, 'customer_uuid', c.id, 'is_draft', false, 'finalized', true,
      'subtotal', v_net, 'tax_amount', v_tax, 'tax_rate', CASE WHEN v_mwst THEN 19 ELSE 0 END,
      'notes', 'Vielen Dank - Alix Lasers',
      'pdf_path', 'monatslauf/' || p_run_date::text || '/' || v_key || '.pdf',
      'line_items', jsonb_build_array(jsonb_build_object(
        'name', 'Monatliche Ratenzahlung aus ' || v_ref, 'description', 'Vielen Dank - Alix Lasers',
        'quantity', 1, 'rate', v_net, 'amount', v_net))))
  RETURNING * INTO inv;

  IF v_mwst THEN
    v_num := 'RE-' || public.assign_invoice_number(inv.id);
  ELSE
    v_period := 'RA-' || to_char(p_run_date, 'YYYY-MM');
    INSERT INTO public.invoice_number_ranges(period) VALUES (v_period) ON CONFLICT (period) DO NOTHING;
    UPDATE public.invoice_number_ranges
       SET last_value = greatest(last_value + 1, start_value), updated_at = now()
     WHERE period = v_period AND status <> 'closed'
     RETURNING last_value INTO v_seq;
    IF v_seq IS NULL THEN RAISE EXCEPTION 'Nummernkreis % ist geschlossen', v_period; END IF;
    v_num := v_period || '-' || lpad(v_seq::text, 4, '0');
  END IF;

  UPDATE public.zoho_invoices
     SET invoice_number = v_num, status = 'sent', raw_data = raw_data || jsonb_build_object('document_number', v_num)
   WHERE id = inv.id
  RETURNING * INTO inv;

  v_next := (p_run_date + make_interval(months => v_step))::date;
  v_status := CASE WHEN p.end_date IS NOT NULL AND v_next > p.end_date THEN 'expired' ELSE p.status END;
  UPDATE public.zoho_recurring_profiles
     SET last_sent_date = p_run_date, next_invoice_date = v_next, status = v_status
   WHERE id = p.id;

  RETURN jsonb_build_object('invoice_id', inv.id, 'number', v_num, 'invoice', to_jsonb(inv),
    'recipient', v_mail, 'contract_ended', v_status = 'expired', 'next_invoice_date', v_next);
END;
$function$;

REVOKE ALL ON FUNCTION public.monatslauf_claim(uuid, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monatslauf_claim(uuid, date, uuid) TO service_role;