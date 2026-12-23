CREATE TABLE public.voice_greeting_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  salutation text CHECK (salutation IN ('herr','frau')),
  first_name text NOT NULL,
  last_name text NOT NULL,
  consent_note text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by uuid NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, customer_id)
);
CREATE INDEX voice_greeting_consents_customer_idx ON public.voice_greeting_consents (customer_id);
REVOKE ALL ON public.voice_greeting_consents FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.voice_greeting_consents TO service_role;
ALTER TABLE public.voice_greeting_consents ENABLE ROW LEVEL SECURITY;