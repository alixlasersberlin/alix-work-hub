CREATE TABLE public.voice_connect_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off','test','active')),
  lookup_enabled boolean NOT NULL DEFAULT false,
  callback_enabled boolean NOT NULL DEFAULT false,
  summary_enabled boolean NOT NULL DEFAULT false,
  expected_agent_id text CHECK (expected_agent_id IS NULL OR length(expected_agent_id) BETWEEN 1 AND 100),
  summary_retention_days integer NOT NULL DEFAULT 30 CHECK (summary_retention_days BETWEEN 1 AND 365),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.voice_connect_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.voice_connect_settings TO service_role;
ALTER TABLE public.voice_connect_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.voice_callback_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  conversation_id text NOT NULL CHECK (length(conversation_id) BETWEEN 1 AND 120),
  caller_name text CHECK (caller_name IS NULL OR length(caller_name) <= 120),
  phone_e164 text NOT NULL CHECK (length(phone_e164) BETWEEN 8 AND 16),
  concern text CHECK (concern IS NULL OR length(concern) <= 500),
  department text NOT NULL DEFAULT 'allgemein' CHECK (department IN ('sales','lieferungen','technik','finance','allgemein')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','done','dismissed')),
  is_test boolean NOT NULL DEFAULT false,
  handled_by uuid,
  handled_at timestamptz,
  internal_note text CHECK (internal_note IS NULL OR length(internal_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX voice_callback_requests_queue_idx ON public.voice_callback_requests (tenant_id, created_at DESC);
REVOKE ALL ON public.voice_callback_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.voice_callback_requests TO service_role;
ALTER TABLE public.voice_callback_requests ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.voice_call_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  conversation_id text NOT NULL CHECK (length(conversation_id) BETWEEN 1 AND 120),
  agent_id text CHECK (agent_id IS NULL OR length(agent_id) <= 100),
  lookup_status text CHECK (lookup_status IS NULL OR lookup_status IN ('known','unknown','ambiguous')),
  matched_customer_id uuid,
  lookup_at timestamptz,
  summary text CHECK (summary IS NULL OR length(summary) <= 600),
  call_successful text CHECK (call_successful IS NULL OR length(call_successful) <= 20),
  duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 86400),
  summary_received_at timestamptz,
  purge_after timestamptz,
  is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, conversation_id)
);
CREATE INDEX voice_call_events_recent_idx ON public.voice_call_events (tenant_id, created_at DESC);
CREATE INDEX voice_call_events_purge_idx ON public.voice_call_events (purge_after) WHERE purge_after IS NOT NULL;
REVOKE ALL ON public.voice_call_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.voice_call_events TO service_role;
ALTER TABLE public.voice_call_events ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER voice_connect_settings_updated_at BEFORE UPDATE ON public.voice_connect_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER voice_callback_requests_updated_at BEFORE UPDATE ON public.voice_callback_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER voice_call_events_updated_at BEFORE UPDATE ON public.voice_call_events
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.voice_connect_settings (tenant_id)
SELECT id FROM public.tenants WHERE code = 'DE';