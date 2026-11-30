ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS invoice_sent_at timestamptz;
COMMENT ON COLUMN public.orders.invoice_sent_at IS 'First evidenced invoice dispatch; monotonic, maintained only by database invoice evidence triggers.';

CREATE OR REPLACE FUNCTION public.order_first_invoice_sent(p_order uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
WITH o AS (SELECT * FROM public.orders WHERE id=p_order),
i AS (
 SELECT z.id,z.invoice_number,z.source_system,z.raw_data,z.created_at FROM public.zoho_invoices z,o
 WHERE z.raw_data->>'order_id'=o.id::text OR (z.source_system=o.source_system AND z.reference_number=o.order_number AND nullif(o.order_number,'') IS NOT NULL)
 UNION ALL
 SELECT z.id,z.invoice_number,z.source_system,z.raw_data,z.created_at FROM public.zoho_recurring_invoices z,o
 WHERE z.raw_data->>'order_id'=o.id::text OR (z.source_system=o.source_system AND z.reference_number=o.order_number AND nullif(o.order_number,'') IS NOT NULL)
), evidence AS (
 SELECT COALESCE(e.sent_at,e.created_at) at FROM public.email_send_log e,o
 WHERE e.status='sent' AND COALESCE(e.metadata->>'role','primary')='primary'
 AND (e.metadata->>'order_id'=o.id::text AND (e.template IN ('auto-deposit-invoice','shopify-invoice','invoice-mail') OR e.metadata ? 'invoice_id' OR e.metadata ? 'deposit_id')
 OR e.source_id LIKE 'az-invoice-'||o.id::text||'-%'
 OR EXISTS (SELECT 1 FROM i WHERE e.source_id IN ('zoho-inv-'||i.id::text,'shopify-invoice-'||i.id::text,i.id::text)
 OR (e.metadata->>'invoice_number'=i.invoice_number AND (e.source_system=i.source_system OR EXISTS (SELECT 1 FROM public.customers c WHERE c.id=o.customer_id AND lower(c.email)=lower(e.recipient_email))))))
 UNION ALL
 SELECT COALESCE(m.sent_at,m.created_at) FROM public.mail_messages m,o
 WHERE m.direction='outbound' AND m.status IN ('sent','delivered','opened','clicked') AND m.invoice_id IS NOT NULL
 AND (m.order_id=o.id OR m.linked_order_id=o.id OR m.invoice_id IN (SELECT id FROM i))
 UNION ALL
 SELECT created_at FROM i WHERE raw_data->>'is_emailed'='true'
 UNION ALL
 SELECT o.updated_at FROM o WHERE o.auto_az->>'status'='sent' OR o.shopify_invoice_state->>'status'='sent'
)
SELECT min(at) FROM evidence;
$$;
REVOKE ALL ON FUNCTION public.order_first_invoice_sent(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.order_first_invoice_sent(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.orders_invoice_edit_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_sent timestamptz; v_machine boolean;
BEGIN
 v_machine := (auth.uid() IS NULL AND auth.role()='service_role') OR
 (session_user='postgres' AND COALESCE(current_setting('role',true),'none')='none' AND auth.uid() IS NULL AND nullif(current_setting('request.jwt.claims',true),'') IS NULL);
 IF TG_TABLE_NAME='orders' THEN
  IF TG_OP='INSERT' THEN
   IF NEW.invoice_sent_at IS NOT NULL AND NOT v_machine THEN RAISE EXCEPTION 'Der Rechnungsversandzeitpunkt wird ausschließlich vom System gesetzt.' USING ERRCODE='42501'; END IF;
   RETURN NEW;
  END IF;
  IF NEW.invoice_sent_at IS DISTINCT FROM OLD.invoice_sent_at THEN
   IF OLD.invoice_sent_at IS NOT NULL OR NOT (v_machine OR (pg_trigger_depth()>1 AND (to_jsonb(NEW)-'invoice_sent_at')=(to_jsonb(OLD)-'invoice_sent_at'))) THEN
    RAISE EXCEPTION 'Der Rechnungsversandzeitpunkt darf nicht geändert oder entfernt werden.' USING ERRCODE='42501';
   END IF;
  END IF;
  v_sent:=OLD.invoice_sent_at;
  IF v_sent IS NULL AND NOT v_machine AND NOT public.is_admin() THEN v_sent:=public.order_first_invoice_sent(OLD.id); END IF;
  IF v_sent IS NOT NULL AND NOT v_machine AND NOT public.is_admin() THEN
   IF NOT (pg_trigger_depth()>1 AND OLD.invoice_sent_at IS NULL AND NEW.invoice_sent_at IS NOT NULL AND (to_jsonb(NEW)-'invoice_sent_at')=(to_jsonb(OLD)-'invoice_sent_at')) THEN
    RAISE EXCEPTION 'Zu diesem Auftrag wurde bereits eine Rechnung versendet. Änderungen sind nur für Admin oder Super Admin erlaubt.' USING ERRCODE='42501';
   END IF;
  END IF;
  NEW.invoice_sent_at:=COALESCE(OLD.invoice_sent_at,NEW.invoice_sent_at,v_sent);
  RETURN NEW;
 END IF;
 -- Lock both original and destination orders, preventing item moves around the guard.
 IF NOT v_machine AND NOT public.is_admin() THEN
  IF TG_OP IN ('UPDATE','DELETE') THEN
   SELECT COALESCE(o.invoice_sent_at,public.order_first_invoice_sent(o.id)) INTO v_sent FROM public.orders o WHERE o.id=OLD.order_id FOR UPDATE;
   IF v_sent IS NOT NULL THEN RAISE EXCEPTION 'Zu diesem Auftrag wurde bereits eine Rechnung versendet. Änderungen sind nur für Admin oder Super Admin erlaubt.' USING ERRCODE='42501'; END IF;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
   SELECT COALESCE(o.invoice_sent_at,public.order_first_invoice_sent(o.id)) INTO v_sent FROM public.orders o WHERE o.id=NEW.order_id FOR UPDATE;
   IF v_sent IS NOT NULL THEN RAISE EXCEPTION 'Zu diesem Auftrag wurde bereits eine Rechnung versendet. Änderungen sind nur für Admin oder Super Admin erlaubt.' USING ERRCODE='42501'; END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.orders_invoice_edit_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.orders_invoice_edit_guard() TO service_role;
CREATE TRIGGER trg_00_orders_invoice_edit_guard BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.orders_invoice_edit_guard();
CREATE TRIGGER trg_00_order_items_invoice_edit_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.orders_invoice_edit_guard();

CREATE OR REPLACE FUNCTION public.order_record_invoice_dispatch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j jsonb:=to_jsonb(NEW); v_id uuid; v_sent timestamptz;
BEGIN
 -- Restrict candidates first; do not reevaluate every order for each mail event.
 FOR v_id IN
 SELECT o.id FROM public.orders o WHERE o.invoice_sent_at IS NULL AND (
  j->'metadata'->>'order_id'=o.id::text OR j->>'order_id'=o.id::text OR j->>'linked_order_id'=o.id::text
  OR j->>'source_id' LIKE 'az-invoice-'||o.id::text||'-%'
  OR EXISTS (
   SELECT 1 FROM (
    SELECT id,invoice_number,source_system,reference_number,raw_data FROM public.zoho_invoices
    UNION ALL SELECT id,invoice_number,source_system,reference_number,raw_data FROM public.zoho_recurring_invoices
   ) z WHERE (z.raw_data->>'order_id'=o.id::text OR (z.source_system=o.source_system AND z.reference_number=o.order_number AND nullif(o.order_number,'') IS NOT NULL))
   AND (z.id::text=j->>'invoice_id' OR j->>'source_id' IN ('zoho-inv-'||z.id::text,'shopify-invoice-'||z.id::text,z.id::text)
    OR z.invoice_number=j->'metadata'->>'invoice_number' OR (TG_TABLE_NAME IN ('zoho_invoices','zoho_recurring_invoices') AND z.id::text=j->>'id'))
  )
 ) ORDER BY o.id
 LOOP
  v_sent:=public.order_first_invoice_sent(v_id);
  IF v_sent IS NOT NULL THEN UPDATE public.orders SET invoice_sent_at=v_sent WHERE id=v_id AND invoice_sent_at IS NULL; END IF;
 END LOOP;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.order_record_invoice_dispatch() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.order_record_invoice_dispatch() TO service_role;
CREATE TRIGGER trg_order_invoice_mail_log AFTER INSERT OR UPDATE ON public.email_send_log FOR EACH ROW EXECUTE FUNCTION public.order_record_invoice_dispatch();
CREATE TRIGGER trg_order_invoice_mail_message AFTER INSERT OR UPDATE ON public.mail_messages FOR EACH ROW EXECUTE FUNCTION public.order_record_invoice_dispatch();
CREATE TRIGGER trg_order_invoice_zoho AFTER INSERT OR UPDATE ON public.zoho_invoices FOR EACH ROW EXECUTE FUNCTION public.order_record_invoice_dispatch();
CREATE TRIGGER trg_order_invoice_recurring AFTER INSERT OR UPDATE ON public.zoho_recurring_invoices FOR EACH ROW EXECUTE FUNCTION public.order_record_invoice_dispatch();

-- Set-based historical evidence avoids repeated full invoice/mail scans per order.
WITH invoices AS MATERIALIZED (
 SELECT z.id,z.invoice_number,z.source_system,z.reference_number,z.raw_data,z.created_at FROM public.zoho_invoices z
 UNION ALL SELECT z.id,z.invoice_number,z.source_system,z.reference_number,z.raw_data,z.created_at FROM public.zoho_recurring_invoices z
), linked AS MATERIALIZED (
 SELECT o.id order_id,o.customer_id,i.* FROM public.orders o JOIN invoices i ON i.raw_data->>'order_id'=o.id::text
 UNION
 SELECT o.id,o.customer_id,i.* FROM public.orders o JOIN invoices i ON i.source_system=o.source_system AND i.reference_number=o.order_number WHERE nullif(o.order_number,'') IS NOT NULL
), evidence AS (
 SELECT order_id,created_at sent FROM linked WHERE raw_data->>'is_emailed'='true'
 UNION ALL
 SELECT o.id,COALESCE(e.sent_at,e.created_at) FROM public.orders o JOIN public.email_send_log e ON e.metadata->>'order_id'=o.id::text
 WHERE e.status='sent' AND COALESCE(e.metadata->>'role','primary')='primary' AND (e.template IN ('auto-deposit-invoice','shopify-invoice','invoice-mail') OR e.metadata ? 'invoice_id' OR e.metadata ? 'deposit_id')
 UNION ALL
 SELECT o.id,COALESCE(e.sent_at,e.created_at) FROM public.email_send_log e JOIN public.orders o ON substring(e.source_id from '^az-invoice-([0-9a-f-]{36})-')=o.id::text WHERE e.status='sent' AND COALESCE(e.metadata->>'role','primary')='primary'
 UNION ALL
 SELECT l.order_id,COALESCE(e.sent_at,e.created_at) FROM linked l JOIN public.email_send_log e ON e.source_id IN ('zoho-inv-'||l.id::text,'shopify-invoice-'||l.id::text,l.id::text) WHERE e.status='sent' AND COALESCE(e.metadata->>'role','primary')='primary'
 UNION ALL
 SELECT l.order_id,COALESCE(e.sent_at,e.created_at) FROM linked l JOIN public.email_send_log e ON e.metadata->>'invoice_number'=l.invoice_number WHERE e.status='sent' AND COALESCE(e.metadata->>'role','primary')='primary' AND (e.source_system=l.source_system OR EXISTS (SELECT 1 FROM public.customers c WHERE c.id=l.customer_id AND lower(c.email)=lower(e.recipient_email)))
 UNION ALL
 SELECT o.id,COALESCE(m.sent_at,m.created_at) FROM public.mail_messages m JOIN public.orders o ON o.id=m.order_id OR o.id=m.linked_order_id WHERE m.direction='outbound' AND m.invoice_id IS NOT NULL AND m.status IN ('sent','delivered','opened','clicked')
 UNION ALL
 SELECT l.order_id,COALESCE(m.sent_at,m.created_at) FROM linked l JOIN public.mail_messages m ON m.invoice_id=l.id WHERE m.direction='outbound' AND m.status IN ('sent','delivered','opened','clicked')
 UNION ALL
 SELECT id,updated_at FROM public.orders WHERE auto_az->>'status'='sent' OR shopify_invoice_state->>'status'='sent'
), first_sent AS (SELECT order_id,min(sent) sent FROM evidence GROUP BY order_id)
UPDATE public.orders o SET invoice_sent_at=f.sent FROM first_sent f WHERE o.id=f.order_id AND o.invoice_sent_at IS NULL;