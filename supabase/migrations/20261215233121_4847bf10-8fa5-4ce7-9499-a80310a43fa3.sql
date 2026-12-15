CREATE OR REPLACE FUNCTION public.ph_next_product_id(p_name text, p_slug text, p_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE base text; candidate text;
BEGIN
  base := upper(trim(both '-' from regexp_replace(coalesce(nullif(trim(p_slug), ''), p_name, ''), '[^a-zA-Z0-9]+', '-', 'g')));
  candidate := CASE WHEN base = '' THEN NULL ELSE 'ALX-' || left(base, 80) END;
  IF candidate IS NULL OR EXISTS (SELECT 1 FROM public.ph_products WHERE alix_product_id = candidate AND id IS DISTINCT FROM p_id) THEN
    candidate := coalesce(candidate, 'ALX') || '-' || upper(left(replace(coalesce(p_id, gen_random_uuid())::text, '-', ''), 8));
  END IF;
  RETURN candidate;
END $$;

CREATE OR REPLACE FUNCTION public.ph_assign_product_id()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.alix_product_id IS NULL OR trim(NEW.alix_product_id) = '' THEN
    NEW.alix_product_id := public.ph_next_product_id(NEW.name, NEW.slug, NEW.id);
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.ph_next_product_id(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ph_next_product_id(text, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.ph_assign_product_id() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ph_assign_product_id ON public.ph_products;
CREATE TRIGGER trg_ph_assign_product_id BEFORE INSERT ON public.ph_products
FOR EACH ROW EXECUTE FUNCTION public.ph_assign_product_id();