ALTER TABLE public.voice_callback_requests
  ADD COLUMN IF NOT EXISTS history jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS customer_id uuid,
  ADD COLUMN IF NOT EXISTS notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz;

ALTER TABLE public.voice_connect_settings
  ADD COLUMN IF NOT EXISTS callback_config jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS voice_callback_requests_tenant_created_idx
  ON public.voice_callback_requests (tenant_id, created_at DESC);