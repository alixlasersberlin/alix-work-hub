CREATE SCHEMA IF NOT EXISTS finance_handover_private;
REVOKE ALL ON SCHEMA finance_handover_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA finance_handover_private TO authenticated, service_role;

ALTER FUNCTION public.finance_set_invoice_handover(jsonb, text, date, text, text) SET SCHEMA finance_handover_private;
ALTER FUNCTION public.collect_handover_case(uuid, text, date, jsonb, text, text) SET SCHEMA finance_handover_private;

CREATE OR REPLACE FUNCTION public.finance_set_invoice_handover(
  p_items jsonb, p_to text, p_date date, p_partner text DEFAULT NULL, p_file_number text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT finance_handover_private.finance_set_invoice_handover(p_items, p_to, p_date, p_partner, p_file_number);
$$;
REVOKE ALL ON FUNCTION public.finance_set_invoice_handover(jsonb, text, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_set_invoice_handover(jsonb, text, date, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.collect_handover_case(
  p_customer_id uuid, p_kind text, p_date date, p_items jsonb,
  p_partner text DEFAULT NULL, p_file_number text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT finance_handover_private.collect_handover_case(p_customer_id, p_kind, p_date, p_items, p_partner, p_file_number);
$$;
REVOKE ALL ON FUNCTION public.collect_handover_case(uuid, text, date, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.collect_handover_case(uuid, text, date, jsonb, text, text) TO authenticated, service_role;