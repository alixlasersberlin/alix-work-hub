CREATE INDEX IF NOT EXISTS idx_zi_order_invoice_evidence ON public.zoho_invoices ((raw_data->>'order_id'));
CREATE INDEX IF NOT EXISTS idx_zri_order_invoice_evidence ON public.zoho_recurring_invoices ((raw_data->>'order_id'));
CREATE INDEX IF NOT EXISTS idx_zi_source_reference_evidence ON public.zoho_invoices (source_system,reference_number);
CREATE INDEX IF NOT EXISTS idx_zri_source_reference_evidence ON public.zoho_recurring_invoices (source_system,reference_number);
CREATE INDEX IF NOT EXISTS idx_email_invoice_evidence_number ON public.email_send_log ((metadata->>'invoice_number')) WHERE status='sent';

CREATE OR REPLACE FUNCTION public.order_record_invoice_dispatch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j jsonb:=to_jsonb(NEW); v_id uuid; v_sent timestamptz; v_invoice_id text; v_direct_order text;
BEGIN
 IF TG_TABLE_NAME='email_send_log' AND (j->>'status'<>'sent' OR COALESCE(j->'metadata'->>'role','primary')<>'primary') THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='mail_messages' AND (j->>'direction'<>'outbound' OR j->>'status' NOT IN ('sent','delivered','opened','clicked') OR j->>'invoice_id' IS NULL) THEN RETURN NEW; END IF;
 v_invoice_id := COALESCE(j->>'invoice_id',CASE WHEN TG_TABLE_NAME IN ('zoho_invoices','zoho_recurring_invoices') THEN j->>'id' END,substring(j->>'source_id' from '^(?:zoho-inv-|shopify-invoice-)?([0-9a-f-]{36})$'));
 v_direct_order := COALESCE(j->'metadata'->>'order_id',j->>'order_id',substring(j->>'source_id' from '^az-invoice-([0-9a-f-]{36})-'),CASE WHEN TG_TABLE_NAME='orders' THEN j->>'id' END);
 FOR v_id IN
 WITH matched AS MATERIALIZED (
  SELECT id,source_system,reference_number,raw_data FROM public.zoho_invoices WHERE id::text=v_invoice_id OR invoice_number=j->'metadata'->>'invoice_number'
  UNION ALL
  SELECT id,source_system,reference_number,raw_data FROM public.zoho_recurring_invoices WHERE id::text=v_invoice_id OR invoice_number=j->'metadata'->>'invoice_number'
 ), candidates AS (
  SELECT o.id FROM public.orders o WHERE o.id::text=v_direct_order OR o.id::text=j->>'linked_order_id'
  UNION
  SELECT o.id FROM matched z JOIN public.orders o ON o.id::text=z.raw_data->>'order_id'
  UNION
  SELECT o.id FROM matched z JOIN public.orders o ON o.source_system=z.source_system AND o.order_number=z.reference_number WHERE nullif(o.order_number,'') IS NOT NULL
 )
 SELECT o.id FROM candidates c JOIN public.orders o ON o.id=c.id WHERE o.invoice_sent_at IS NULL ORDER BY o.id
 LOOP
  v_sent:=public.order_first_invoice_sent(v_id);
  IF v_sent IS NOT NULL THEN UPDATE public.orders SET invoice_sent_at=v_sent WHERE id=v_id AND invoice_sent_at IS NULL; END IF;
 END LOOP;
 RETURN NEW;
END;
$$;
CREATE TRIGGER trg_order_invoice_insert_evidence AFTER INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION public.order_record_invoice_dispatch();