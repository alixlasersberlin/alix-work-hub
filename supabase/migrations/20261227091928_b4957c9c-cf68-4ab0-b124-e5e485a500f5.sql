CREATE TABLE public.lo_at_takeovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  original_offer_id uuid NOT NULL,
  original_offer_number text NOT NULL,
  at_customer_id uuid,
  at_customer_name text,
  de_customer_id uuid,
  de_customer_name text,
  authorized_entity text,
  authorization_evidence text,
  tax_rule text,
  tax_rate numeric(5,2),
  tax_confirmed_by text,
  tax_evidence text,
  case_evidence text,
  note text,
  status text NOT NULL DEFAULT 'draft',
  confirmed_by uuid,
  confirmed_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lo_at_takeovers_status_chk CHECK (status IN ('draft','confirmed','cancelled')),
  CONSTRAINT lo_at_takeovers_rate_chk CHECK (tax_rate IS NULL OR (tax_rate >= 0 AND tax_rate <= 100)),
  CONSTRAINT lo_at_takeovers_customer_chk CHECK (de_customer_id IS NULL OR de_customer_id IS DISTINCT FROM at_customer_id)
);
CREATE UNIQUE INDEX lo_at_takeovers_one_active ON public.lo_at_takeovers (original_offer_id) WHERE status <> 'cancelled';

REVOKE ALL ON public.lo_at_takeovers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lo_at_takeovers TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.lo_at_takeovers TO service_role;

ALTER TABLE public.lo_at_takeovers ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_at_takeovers_super_admin_read ON public.lo_at_takeovers FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin'::text)));

CREATE OR REPLACE FUNCTION public.lo_at_takeover_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF OLD.status = 'cancelled' THEN RAISE EXCEPTION 'Zurückgezogener Übernahmefall ist unveränderbar'; END IF;
  IF NEW.original_offer_id IS DISTINCT FROM OLD.original_offer_id OR NEW.original_offer_number IS DISTINCT FROM OLD.original_offer_number
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Bezug des Übernahmefalls ist unveränderbar';
  END IF;
  IF OLD.status = 'confirmed' THEN
    IF NEW.status <> 'cancelled' OR (to_jsonb(NEW) - ARRAY['status','cancelled_by','cancelled_at','cancel_reason','updated_by','updated_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','cancelled_by','cancelled_at','cancel_reason','updated_by','updated_at']) THEN
      RAISE EXCEPTION 'Bestätigter Übernahmefall kann nur zurückgezogen werden';
    END IF;
  END IF;
  IF NEW.status = 'confirmed' AND OLD.status = 'draft' THEN
    IF NEW.de_customer_id IS NULL OR coalesce(btrim(NEW.authorized_entity),'') = '' OR coalesce(btrim(NEW.authorization_evidence),'') = ''
       OR coalesce(btrim(NEW.tax_rule),'') = '' OR NEW.tax_rate IS NULL OR coalesce(btrim(NEW.tax_confirmed_by),'') = ''
       OR coalesce(btrim(NEW.tax_evidence),'') = '' OR coalesce(btrim(NEW.case_evidence),'') = '' OR NEW.confirmed_by IS NULL OR NEW.confirmed_at IS NULL THEN
      RAISE EXCEPTION 'Übernahmefall unvollständig – Bestätigung nicht möglich';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lo_at_takeover_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER lo_at_takeover_guard BEFORE UPDATE ON public.lo_at_takeovers FOR EACH ROW EXECUTE FUNCTION public.lo_at_takeover_guard();