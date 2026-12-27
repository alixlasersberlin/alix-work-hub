CREATE OR REPLACE FUNCTION public.mpw_mail_enqueue() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN IF auth.role()='service_role' AND NEW.source_system='internal' AND NEW.raw_data->>'created_from'='mediapaket_website' THEN NEW.raw_data := NEW.raw_data || jsonb_build_object('media_mail',jsonb_build_object('status','pending','attempts',0)); END IF; RETURN NEW; END $$;
CREATE TRIGGER mpw_mail_enqueue BEFORE INSERT ON public.zoho_invoices FOR EACH ROW EXECUTE FUNCTION public.mpw_mail_enqueue();
CREATE OR REPLACE FUNCTION public.mpw_mail_claim(p_invoice uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE i public.zoho_invoices%ROWTYPE; c public.customers%ROWTYPE; k public.mediapaket_website_contracts%ROWTYPE; token uuid:=gen_random_uuid(); attempts integer; BEGIN
IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
SELECT * INTO i FROM public.zoho_invoices WHERE id=p_invoice FOR UPDATE;
IF NOT FOUND OR i.source_system<>'internal' OR i.raw_data->>'created_from' IS DISTINCT FROM 'mediapaket_website' OR i.raw_data->'media_mail'->>'status' IS DISTINCT FROM 'pending' THEN RETURN NULL; END IF;
attempts:=coalesce((i.raw_data->'media_mail'->>'attempts')::integer,0); IF attempts>=3 THEN RETURN NULL; END IF;
SELECT * INTO k FROM public.mediapaket_website_contracts WHERE id=(i.raw_data->>'contract_id')::uuid AND media_package_id=(i.raw_data->>'media_package_id')::uuid;
IF NOT FOUND OR k.tenant_id IS DISTINCT FROM i.tenant_id THEN RAISE EXCEPTION 'contract mismatch'; END IF;
SELECT * INTO c FROM public.customers WHERE id=k.customer_id;
IF NOT FOUND OR public.tenant_source_locked(c.source_system) OR NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=i.tenant_id AND code='DE' AND is_active) THEN RAISE EXCEPTION 'customer or tenant unavailable'; END IF;
UPDATE public.zoho_invoices SET raw_data=jsonb_set(raw_data,'{media_mail}',jsonb_build_object('status','preparing','claim',token,'attempts',attempts+1,'recipient',lower(btrim(c.email)),'updated_at',now())) WHERE id=i.id;
RETURN jsonb_build_object('claim',token,'invoice',to_jsonb(i),'recipient',lower(btrim(c.email)),'customer_id',c.id);
END $$;
CREATE OR REPLACE FUNCTION public.mpw_mail_transition(p_invoice uuid,p_claim uuid,p_status text,p_provider text DEFAULT NULL,p_error text DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE i public.zoho_invoices%ROWTYPE; old_status text; BEGIN
IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
SELECT * INTO i FROM public.zoho_invoices WHERE id=p_invoice FOR UPDATE;
IF NOT FOUND OR i.raw_data->'media_mail'->>'claim' IS DISTINCT FROM p_claim::text THEN RETURN false; END IF;
old_status:=i.raw_data->'media_mail'->>'status';
IF NOT ((old_status='preparing' AND p_status IN ('pending','sending')) OR (old_status='sending' AND p_status IN ('sent','uncertain'))) OR (p_status='sent' AND coalesce(p_provider,'')='') THEN RETURN false; END IF;
UPDATE public.zoho_invoices SET raw_data=jsonb_set(raw_data,'{media_mail}',raw_data->'media_mail'||jsonb_build_object('status',p_status,'provider_message_id',p_provider,'error',left(p_error,300),'updated_at',now())) WHERE id=p_invoice;
RETURN true; END $$;
REVOKE ALL ON FUNCTION public.mpw_mail_enqueue(),public.mpw_mail_claim(uuid),public.mpw_mail_transition(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mpw_mail_claim(uuid),public.mpw_mail_transition(uuid,uuid,text,text,text) TO service_role;