CREATE OR REPLACE FUNCTION public.ea_prod_facts(p_customer_number text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s jsonb := public.ea_settings(); a jsonb; g jsonb; c public.customers%ROWTYPE; n integer;
  v_notes_on boolean; v_inv_on boolean; v_notes boolean; v_inv boolean; v_country text; v_domestic boolean;
BEGIN
  IF p_customer_number IS NULL OR length(p_customer_number) = 0 OR length(p_customer_number) > 64 THEN
    RETURN jsonb_build_object('status', 'unknown');
  END IF;
  v_notes_on := coalesce((s->'notes_enabled') = 'true'::jsonb, false);
  v_inv_on := coalesce((s->'invoices_enabled') = 'true'::jsonb, false);
  IF NOT (v_notes_on OR v_inv_on) THEN RETURN jsonb_build_object('status', 'disabled'); END IF;
  a := CASE WHEN jsonb_typeof(s->'customers') = 'object' THEN s->'customers'->p_customer_number END;
  IF a IS NOT NULL AND jsonb_typeof(a) <> 'object' THEN a := NULL; END IF;
  -- Gemeinsame Freigabe für alle Studios; ein ausdrücklicher Kundeneintrag hat Vorrang (auch als Sperre).
  g := CASE WHEN jsonb_typeof(s->'all_customers') = 'object' THEN s->'all_customers' END;
  v_notes := v_notes_on AND coalesce(coalesce(a->'notes', g->'notes') = 'true'::jsonb, false);
  v_inv := v_inv_on AND coalesce(coalesce(a->'invoices', g->'invoices') = 'true'::jsonb, false);
  IF NOT (v_notes OR v_inv) THEN RETURN jsonb_build_object('status', 'not_authorized'); END IF;

  SELECT count(*) INTO n FROM public.customers WHERE external_customer_id = p_customer_number;
  IF n = 0 THEN RETURN jsonb_build_object('status', 'unknown'); END IF;
  IF n > 1 THEN RETURN jsonb_build_object('status', 'ambiguous'); END IF;
  SELECT * INTO c FROM public.customers WHERE external_customer_id = p_customer_number;
  IF public.tenant_source_locked(c.source_system) THEN RETURN jsonb_build_object('status', 'tenant_blocked'); END IF;

  v_country := upper(btrim(coalesce(c.billing_address->>'country', c.billing_address->>'country_code', '')));
  -- Fehlendes Land wird nie pauschal bestätigt: nur der einzelne Kundeneintrag zählt.
  v_domestic := c.accounting_region = 'EU'
    AND (v_country IN ('DE', 'DEU', 'DEUTSCHLAND', 'GERMANY')
         OR (v_country = '' AND coalesce((a->'domestic_confirmed') = 'true'::jsonb, false)));
  RETURN jsonb_build_object('status', 'matched', 'customer_id', c.id, 'write_note', v_notes, 'invoices', v_inv,
    'recipient', coalesce(btrim(c.email), '') ~ '^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$', 'domestic', v_domestic);
END $function$;