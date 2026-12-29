-- Hetzner-Sicherung: Einstellungen aus backup_settings dürfen nur noch Zahlenwerte zur Feinsteuerung ändern.
-- Dienstadresse, gesicherte Schemas und Bucket-Ausnahmen stehen fest, damit niemand mit Schreibrecht auf
-- backup_settings den Dienstaufruf (mit Zugang) umleiten oder den Sicherungsumfang verkleinern kann.
CREATE OR REPLACE FUNCTION public.backup_queue_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'workers', 4, 'max_items', 25, 'max_bytes', 41943040, 'lease_seconds', 300, 'max_attempts', 8,
    'restore_object_sample', 200, 'stall_minutes', 30, 'page_rows', 5000, 'page_bytes', 4194304, 'rerun_window_hours', 6)
  || COALESCE((SELECT jsonb_object_agg(e.key, e.value)
                 FROM (SELECT value FROM public.backup_settings WHERE key = 'hetzner_queue' AND jsonb_typeof(value) = 'object' ORDER BY updated_at DESC NULLS LAST LIMIT 1) s,
                      jsonb_each(s.value) e
                WHERE jsonb_typeof(e.value) = 'number'
                  AND e.key IN ('workers','max_items','max_bytes','lease_seconds','max_attempts','restore_object_sample','stall_minutes','page_rows','page_bytes','rerun_window_hours')), '{}'::jsonb)
  || jsonb_build_object(
    'function_url', 'https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/sync-backup-to-hetzner',
    'schemas', jsonb_build_array('public'), 'exclude_buckets', '[]'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.backup_queue_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backup_queue_config() TO service_role;