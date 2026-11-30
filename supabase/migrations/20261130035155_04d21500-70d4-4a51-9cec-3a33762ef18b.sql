-- 1) Alix-ID: no self-service updates (status could be reactivated)
DROP POLICY IF EXISTS ai_update_own ON public.alix_identities;
REVOKE UPDATE ON public.alix_identities FROM authenticated, anon;

-- 2) Delivery approvals: stage-role enforcement on the server
CREATE OR REPLACE FUNCTION public.delivery_approvals_stage_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW; -- system / service jobs
  END IF;
  IF public.has_role('Super Admin') THEN
    RETURN NEW;
  END IF;

  IF ROW(NEW.unlocked_by, NEW.unlocked_at, NEW.unlock_reason)
     IS DISTINCT FROM ROW(OLD.unlocked_by, OLD.unlocked_at, OLD.unlock_reason) THEN
    RAISE EXCEPTION 'Entsperrung nur durch Super Admin' USING ERRCODE = '42501';
  END IF;

  IF ROW(NEW.warehouse_status, NEW.warehouse_checks, NEW.warehouse_comment, NEW.warehouse_by,
         NEW.warehouse_by_name, NEW.warehouse_at, NEW.warehouse_ip, NEW.warehouse_signature)
     IS DISTINCT FROM ROW(OLD.warehouse_status, OLD.warehouse_checks, OLD.warehouse_comment, OLD.warehouse_by,
         OLD.warehouse_by_name, OLD.warehouse_at, OLD.warehouse_ip, OLD.warehouse_signature)
     AND NOT (public.has_role('Freigeber Bereitstellung') OR public.has_role('Bereitstellung') OR public.has_role('Order')) THEN
    RAISE EXCEPTION 'Keine Berechtigung für die Freigabestufe Bereitstellung' USING ERRCODE = '42501';
  END IF;

  IF ROW(NEW.accounting_status, NEW.accounting_checks, NEW.accounting_comment, NEW.accounting_by,
         NEW.accounting_by_name, NEW.accounting_at, NEW.accounting_ip, NEW.accounting_signature)
     IS DISTINCT FROM ROW(OLD.accounting_status, OLD.accounting_checks, OLD.accounting_comment, OLD.accounting_by,
         OLD.accounting_by_name, OLD.accounting_at, OLD.accounting_ip, OLD.accounting_signature)
     AND NOT (public.has_role('Freigeber Buchhaltung') OR public.has_role('Buchhaltung Admin') OR public.has_role('Buchhaltung EU')
              OR public.has_role('Buchhaltung CH') OR public.has_role('Finance')) THEN
    RAISE EXCEPTION 'Keine Berechtigung für die Freigabestufe Buchhaltung' USING ERRCODE = '42501';
  END IF;

  IF ROW(NEW.dispatch_status, NEW.dispatch_checks, NEW.dispatch_comment, NEW.dispatch_by,
         NEW.dispatch_by_name, NEW.dispatch_at, NEW.dispatch_ip, NEW.dispatch_signature)
     IS DISTINCT FROM ROW(OLD.dispatch_status, OLD.dispatch_checks, OLD.dispatch_comment, OLD.dispatch_by,
         OLD.dispatch_by_name, OLD.dispatch_at, OLD.dispatch_ip, OLD.dispatch_signature)
     AND NOT (public.has_role('Freigeber Tourenplanung') OR public.has_role('Tourenplanung')) THEN
    RAISE EXCEPTION 'Keine Berechtigung für die Freigabestufe Tourenplanung' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delivery_approvals_stage_guard() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS trg_delivery_approvals_stage_guard ON public.delivery_approvals;
CREATE TRIGGER trg_delivery_approvals_stage_guard
  BEFORE UPDATE ON public.delivery_approvals
  FOR EACH ROW EXECUTE FUNCTION public.delivery_approvals_stage_guard();

-- 3) Mail templates: category-scoped editing
CREATE OR REPLACE FUNCTION public.can_manage_mail_template_category(_category text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_admin()
    OR (public.has_role('Marketing') AND lower(coalesce(_category, '')) IN ('marketing', 'newsletter'))
    OR (public.has_role('Finance') AND lower(coalesce(_category, '')) = 'finance')
    OR ((public.has_role('Kundenservice') OR public.has_role('Technik')) AND lower(coalesce(_category, '')) IN ('service', 'repair'));
$$;
REVOKE EXECUTE ON FUNCTION public.can_manage_mail_template_category(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_mail_template_category(text) TO authenticated, service_role;

DROP POLICY IF EXISTS mail_templates_update ON public.mail_templates;
CREATE POLICY mail_templates_update ON public.mail_templates
  FOR UPDATE TO authenticated
  USING (public.can_manage_mail_template_category(category))
  WITH CHECK (public.can_manage_mail_template_category(category));

DROP POLICY IF EXISTS mail_templates_insert ON public.mail_templates;
CREATE POLICY mail_templates_insert ON public.mail_templates
  FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_mail_template_category(category));

-- 4) Public catalogs: never expose access_password; protected content only after server check
CREATE OR REPLACE FUNCTION public.ph_catalog_public(_catalog_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ph_catalogs c
    WHERE c.id = _catalog_id
      AND c.status = 'published'
      AND c.is_public = true
      AND (c.expires_at IS NULL OR c.expires_at >= current_date)
      AND coalesce(c.access_password, '') = ''
  )
$$;

DROP POLICY IF EXISTS ph_cat_public ON public.ph_catalogs;
REVOKE SELECT ON public.ph_catalogs FROM anon;

CREATE OR REPLACE FUNCTION public.ph_catalog_open(p_slug text, p_password text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.ph_catalogs%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.ph_catalogs
   WHERE slug = p_slug AND status = 'published' AND is_public = true
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'missing');
  END IF;
  IF c.expires_at IS NOT NULL AND c.expires_at < current_date THEN
    RETURN jsonb_build_object('state', 'expired');
  END IF;
  IF coalesce(c.access_password, '') <> '' AND coalesce(p_password, '') IS DISTINCT FROM c.access_password THEN
    RETURN jsonb_build_object(
      'state', 'locked',
      'wrong', p_password IS NOT NULL,
      'catalog', jsonb_build_object('name', c.name, 'noindex', c.noindex)
    );
  END IF;
  RETURN jsonb_build_object(
    'state', 'ok',
    'catalog', to_jsonb(c) - 'access_password',
    'items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.sort_order) FROM public.ph_catalog_items i WHERE i.catalog_id = c.id), '[]'::jsonb),
    'pages', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.sort_order) FROM public.ph_catalog_pages p WHERE p.catalog_id = c.id), '[]'::jsonb)
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ph_catalog_open(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.ph_catalog_open(text, text) TO anon, authenticated, service_role;