-- op-light-dunning-claim-facade: definer bodies live in the non-exposed schema, public entry points are invoker facades.
ALTER FUNCTION public.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) SET SCHEMA fibu_due_date_private;
ALTER FUNCTION public.fibu_light_finish_dunning(uuid, text, text) SET SCHEMA fibu_due_date_private;

CREATE OR REPLACE FUNCTION public.fibu_light_claim_dunning(p_invoice_id uuid, p_level smallint, p_recipient text, p_subject text, p_message text DEFAULT NULL, p_open_amount numeric DEFAULT NULL, p_track_token uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public'
AS $function$ SELECT fibu_due_date_private.fibu_light_claim_dunning(p_invoice_id, p_level, p_recipient, p_subject, p_message, p_open_amount, p_track_token); $function$;

CREATE OR REPLACE FUNCTION public.fibu_light_finish_dunning(p_claim_id uuid, p_send_status text, p_error text DEFAULT NULL)
 RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path TO 'public'
AS $function$ SELECT fibu_due_date_private.fibu_light_finish_dunning(p_claim_id, p_send_status, p_error); $function$;

REVOKE ALL ON FUNCTION fibu_due_date_private.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fibu_due_date_private.fibu_light_finish_dunning(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fibu_due_date_private.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fibu_due_date_private.fibu_light_finish_dunning(uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fibu_light_finish_dunning(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fibu_light_finish_dunning(uuid, text, text) TO authenticated, service_role;