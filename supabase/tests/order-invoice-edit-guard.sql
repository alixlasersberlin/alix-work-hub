-- Execute as owner; all probes run as authenticated through a temporary definer
-- to cover RPC writes as well as table writes. No data or role changes persist.
CREATE FUNCTION pg_temp.invoice_edit_probe(p_order uuid, p_action text, p_item uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF p_action='order' THEN UPDATE public.orders SET internal_number=internal_number WHERE id=p_order;
 ELSIF p_action='clear' THEN UPDATE public.orders SET invoice_sent_at=NULL WHERE id=p_order;
 ELSIF p_action='item' THEN INSERT INTO public.order_items(order_id,item_name,quantity,rate,amount) VALUES(p_order,'Temporary regression item',1,1,1);
 ELSIF p_action='move' THEN UPDATE public.order_items SET order_id=p_order WHERE id=p_item;
 ELSIF p_action='note' THEN INSERT INTO public.order_notes(order_id,note_type,note_text,created_by) VALUES(p_order,'internal','Temporary regression note',auth.uid());
 ELSE RAISE EXCEPTION 'Unknown test action'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.invoice_edit_probe(uuid,text,uuid) TO authenticated;

DO $test$
DECLARE v_order uuid; v_item uuid; v_employee uuid; v_admin uuid; v_super uuid; v_blocked boolean; v_role text; v_log uuid; v_invoice uuid;
BEGIN
 SELECT o.id INTO STRICT v_order FROM public.orders o WHERE o.invoice_sent_at IS NULL AND public.order_first_invoice_sent(o.id) IS NULL AND o.customer_id IS NOT NULL LIMIT 1;
 SELECT id INTO STRICT v_item FROM public.order_items WHERE order_id<>v_order LIMIT 1;
 SELECT p.id INTO STRICT v_employee FROM public.user_profiles p WHERE p.is_active AND p.account_status='active' AND p.invitation_status='accepted' AND NOT p.password_reset_required AND EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=p.id AND r.name='Order') AND NOT EXISTS(SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=p.id AND r.name IN ('Admin','Super Admin')) LIMIT 1;
 SELECT ur.user_id INTO STRICT v_admin FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id JOIN public.user_profiles p ON p.id=ur.user_id WHERE r.name='Admin' AND p.is_active AND p.account_status='active' AND p.invitation_status='accepted' AND NOT p.password_reset_required LIMIT 1;
 SELECT ur.user_id INTO STRICT v_super FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id JOIN public.user_profiles p ON p.id=ur.user_id WHERE r.name='Super Admin' AND p.is_active AND p.account_status='active' AND p.invitation_status='accepted' AND NOT p.password_reset_required LIMIT 1;
 BEGIN
  BEGIN
   INSERT INTO public.zoho_invoices(source_system,zoho_invoice_id,invoice_number,status,total,balance,raw_data)
   SELECT source_system,'regression-'||gen_random_uuid(),'TEST-'||gen_random_uuid(),'draft',1,1,jsonb_build_object('order_id',v_order) FROM public.orders WHERE id=v_order RETURNING id INTO v_invoice;
   IF (SELECT invoice_sent_at FROM public.orders WHERE id=v_order) IS NOT NULL THEN RAISE EXCEPTION 'Invoice draft locked the order'; END IF;
   INSERT INTO public.mail_messages(invoice_id,to_email,from_email,subject,status,direction,sent_at)
   VALUES(v_invoice,'regression@example.invalid','regression@example.invalid','Temporary invoice dispatch','sent','outbound','2026-11-30 03:07:00+00');
   IF (SELECT invoice_sent_at FROM public.orders WHERE id=v_order) IS NULL THEN RAISE EXCEPTION 'Ordinary invoice did not lock the order'; END IF;
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_employee,'role','authenticated')::text,true);
   SET LOCAL ROLE authenticated;
   v_blocked:=false;
   BEGIN PERFORM pg_temp.invoice_edit_probe(v_order,'order'); EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
   IF NOT v_blocked THEN RAISE EXCEPTION 'Fachrolle changed order after ordinary invoice dispatch'; END IF;
   RESET ROLE;
   RAISE EXCEPTION USING ERRCODE='ZX002',MESSAGE='Rollback ordinary invoice test';
  EXCEPTION WHEN SQLSTATE 'ZX002' THEN NULL;
  END;
  -- A failed primary or successfully delivered copy must not lock the order.
  INSERT INTO public.email_send_log(source_id,template,status,metadata) VALUES('regression-'||gen_random_uuid(),'auto-deposit-invoice','failed',jsonb_build_object('order_id',v_order,'role','primary'));
  INSERT INTO public.email_send_log(source_id,template,status,metadata) VALUES('regression-'||gen_random_uuid(),'auto-deposit-invoice','sent',jsonb_build_object('order_id',v_order,'role','cc'));
  IF (SELECT invoice_sent_at FROM public.orders WHERE id=v_order) IS NOT NULL THEN RAISE EXCEPTION 'Failed dispatch/copy locked the order'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_employee,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.invoice_edit_probe(v_order,'order');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims','',true);
  INSERT INTO public.email_send_log(source_id,template,status,sent_at,metadata) VALUES('az-invoice-'||v_order||'-regression','customer-shipping-notice','sent','2026-11-30 03:07:00+00',jsonb_build_object('role','primary')) RETURNING id INTO v_log;
  IF (SELECT invoice_sent_at FROM public.orders WHERE id=v_order) IS DISTINCT FROM '2026-11-30 03:07:00+00'::timestamptz THEN RAISE EXCEPTION 'Anzahlungsrechnung did not lock the order'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_employee,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  FOREACH v_role IN ARRAY ARRAY['order','item','move','clear'] LOOP
   v_blocked:=false;
   BEGIN PERFORM pg_temp.invoice_edit_probe(v_order,v_role,v_item); EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
   IF NOT v_blocked THEN RAISE EXCEPTION 'Fachrolle bypassed invoice guard: %',v_role; END IF;
  END LOOP;
  PERFORM pg_temp.invoice_edit_probe(v_order,'note');
  RESET ROLE;
  -- Both exact administrator roles can still change an invoiced order.
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.invoice_edit_probe(v_order,'order');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_super,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.invoice_edit_probe(v_order,'order');
  v_blocked:=false;
  BEGIN PERFORM pg_temp.invoice_edit_probe(v_order,'clear'); EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Admin removed persistent dispatch evidence'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims','',true);
  -- Later log corrections cannot erase historical dispatch.
  UPDATE public.email_send_log SET status='failed' WHERE id=v_log;
  IF (SELECT invoice_sent_at FROM public.orders WHERE id=v_order) IS NULL THEN RAISE EXCEPTION 'Later log change removed persistent lock'; END IF;
  RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='Rollback passed invoice permission regression';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
 END;
END $test$;
DROP FUNCTION pg_temp.invoice_edit_probe(uuid,text,uuid);