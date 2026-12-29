-- lovable-cron-fallback-reviewed: queue worker tick is armed only while a backup run has pending work and unschedules itself after drain; edge workers cannot be woken otherwise
-- Hetzner-Sicherung: dauerhafte, geschützte Warteschlange mit Inventur, Leases, Rücklese-Prüfung,
-- Überwachung und Wiederherstellungstest. Rein additiv: keine bestehende Tabelle wird geändert.

CREATE TABLE public.backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'inventory' CHECK (status IN ('inventory','copying','manifest','verified','failed','cancelled')),
  trigger_source text NOT NULL DEFAULT 'unknown',
  legacy_backup_ids uuid[] NOT NULL DEFAULT '{}',
  target_prefix text NOT NULL,
  cursor jsonb NOT NULL DEFAULT '{}'::jsonb,
  lease_owner text,
  lease_until timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  inventory_done_at timestamptz,
  completed_at timestamptz,
  verified_at timestamptz,
  last_progress_at timestamptz NOT NULL DEFAULT now(),
  items_total integer NOT NULL DEFAULT 0,
  bytes_total bigint NOT NULL DEFAULT 0,
  manifest_key text,
  manifest_sha256 text,
  manifest_size bigint,
  error text,
  restore_status text NOT NULL DEFAULT 'not_started' CHECK (restore_status IN ('not_started','pending','running','passed','failed')),
  restore_started_at timestamptz,
  restore_finished_at timestamptz,
  restore_report jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX backup_runs_one_active ON public.backup_runs ((true)) WHERE status IN ('inventory','copying','manifest');
CREATE INDEX backup_runs_verified_idx ON public.backup_runs (verified_at DESC) WHERE status = 'verified';
GRANT SELECT ON public.backup_runs TO authenticated;
GRANT ALL ON public.backup_runs TO service_role;
ALTER TABLE public.backup_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY backup_runs_admin_read ON public.backup_runs FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

CREATE TABLE public.backup_run_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES public.backup_runs(id),
  kind text NOT NULL CHECK (kind IN ('schema','table','object')),
  source_schema text NOT NULL,
  source_name text NOT NULL,
  object_version text,
  dest_key text NOT NULL,
  expected_size bigint,
  reuse_sha256 text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','leased','verified','failed','source_gone')),
  attempts integer NOT NULL DEFAULT 0,
  lease_owner text,
  lease_until timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  size_bytes bigint,
  sha256 text,
  row_count bigint,
  part_count integer NOT NULL DEFAULT 0,
  verify_mode text,
  last_error text,
  verified_at timestamptz,
  restore_mode text,
  restore_status text NOT NULL DEFAULT 'not_started' CHECK (restore_status IN ('not_started','pending','leased','passed','failed')),
  restore_owner text,
  restore_lease_until timestamptz,
  restore_attempts integer NOT NULL DEFAULT 0,
  restore_detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX backup_run_items_source_uq ON public.backup_run_items (run_id, kind, source_schema, md5(source_name));
CREATE INDEX backup_run_items_queue_idx ON public.backup_run_items (run_id, status, id);
CREATE INDEX backup_run_items_restore_idx ON public.backup_run_items (run_id, restore_status, id);
CREATE INDEX backup_run_items_reuse_idx ON public.backup_run_items (source_schema, md5(source_name), object_version, id DESC) WHERE kind = 'object' AND status = 'verified';
GRANT SELECT ON public.backup_run_items TO authenticated;
GRANT ALL ON public.backup_run_items TO service_role;
ALTER TABLE public.backup_run_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY backup_run_items_admin_read ON public.backup_run_items FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

CREATE TABLE public.backup_run_parts (
  item_id bigint NOT NULL REFERENCES public.backup_run_items(id),
  part_no integer NOT NULL,
  run_id uuid NOT NULL REFERENCES public.backup_runs(id),
  dest_key text NOT NULL,
  size_bytes bigint NOT NULL,
  sha256 text NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, part_no)
);
CREATE INDEX backup_run_parts_run_idx ON public.backup_run_parts (run_id);
GRANT SELECT ON public.backup_run_parts TO authenticated;
GRANT ALL ON public.backup_run_parts TO service_role;
ALTER TABLE public.backup_run_parts ENABLE ROW LEVEL SECURITY;
CREATE POLICY backup_run_parts_admin_read ON public.backup_run_parts FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

CREATE TABLE public.backup_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE,
  kind text NOT NULL,
  run_id uuid REFERENCES public.backup_runs(id),
  message text NOT NULL,
  mail_status text NOT NULL DEFAULT 'pending' CHECK (mail_status IN ('pending','sending','sent','failed','uncertain','skipped')),
  mail_attempts integer NOT NULL DEFAULT 0,
  mail_sent_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX backup_alerts_open_idx ON public.backup_alerts (created_at DESC) WHERE resolved_at IS NULL;
CREATE INDEX backup_alerts_run_idx ON public.backup_alerts (run_id);
GRANT SELECT ON public.backup_alerts TO authenticated;
GRANT ALL ON public.backup_alerts TO service_role;
ALTER TABLE public.backup_alerts ENABLE ROW LEVEL SECURITY;
CREATE POLICY backup_alerts_admin_read ON public.backup_alerts FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION public.backup_queue_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'workers', 4, 'max_items', 25, 'max_bytes', 41943040, 'lease_seconds', 300, 'max_attempts', 8,
    'schemas', jsonb_build_array('public'), 'exclude_buckets', '[]'::jsonb,
    'restore_object_sample', 200, 'stall_minutes', 30, 'page_rows', 5000, 'page_bytes', 4194304,
    'rerun_window_hours', 6)
  || COALESCE((SELECT value FROM public.backup_settings WHERE key = 'hetzner_queue' AND jsonb_typeof(value) = 'object' ORDER BY updated_at DESC NULLS LAST LIMIT 1), '{}'::jsonb);
$$;

CREATE FUNCTION public.backup_object_version(p_version text, p_metadata jsonb, p_updated_at timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT COALESCE(NULLIF(regexp_replace(COALESCE(p_version, ''), '[^A-Za-z0-9_.-]', '', 'g'), ''),
                  md5(COALESCE(p_metadata->>'eTag', '') || '|' || COALESCE(p_updated_at::text, '')));
$$;

CREATE FUNCTION public.backup_arm_worker() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM cron.schedule('backup-queue-worker', '* * * * *', 'select public.backup_dispatch()');
END $$;

CREATE FUNCTION public.backup_disarm_worker() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM cron.unschedule('backup-queue-worker');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE FUNCTION public.backup_post(p_action text, p_count integer DEFAULT 1) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_url text := public.backup_queue_config()->>'function_url'; v_secret text; i integer;
BEGIN
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET' LIMIT 1;
  IF COALESCE(v_url, '') = '' OR COALESCE(v_secret, '') = '' THEN
    RAISE WARNING 'backup_post: Funktionsadresse oder Zugang nicht hinterlegt';
    RETURN false;
  END IF;
  FOR i IN 1..LEAST(GREATEST(COALESCE(p_count, 1), 1), 8) LOOP
    PERFORM net.http_post(
      url := v_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
      body := jsonb_build_object('action', p_action, 'slot', i),
      timeout_milliseconds := 5000);
  END LOOP;
  RETURN true;
END $$;

CREATE FUNCTION public.backup_stamp_legacy(p_run uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.backup_runs;
BEGIN
  SELECT * INTO r FROM public.backup_runs WHERE id = p_run AND status = 'verified';
  IF r.id IS NULL OR cardinality(r.legacy_backup_ids) = 0 THEN RETURN; END IF;
  UPDATE public.backups_metadata
     SET storage_location = 'hetzner_s3_verified:' || r.target_prefix,
         message = left(COALESCE(message, ''), 600) || ' · Hetzner: vollständig gesichert und per Rücklesen geprüft (Lauf '
                   || left(r.id::text, 8) || ', ' || to_char(r.verified_at AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') || ').'
   WHERE id = ANY (r.legacy_backup_ids) AND COALESCE(storage_location, '') NOT LIKE 'hetzner_s3_verified:%';
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'backup_stamp_legacy: %', SQLERRM;
END $$;

CREATE FUNCTION public.backup_start_run(p_source text DEFAULT 'manual-sql', p_legacy_backup_id uuid DEFAULT NULL, p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.backup_runs; v_id uuid := gen_random_uuid(); v_joined boolean := false; v_window interval;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('backup_start_run'));
  v_window := make_interval(hours => LEAST(GREATEST(COALESCE((public.backup_queue_config()->>'rerun_window_hours')::int, 6), 0), 24));
  SELECT * INTO r FROM public.backup_runs WHERE status IN ('inventory','copying','manifest') LIMIT 1;
  IF r.id IS NULL AND NOT COALESCE(p_force, false) THEN
    SELECT * INTO r FROM public.backup_runs WHERE status = 'verified' AND started_at > now() - v_window ORDER BY started_at DESC LIMIT 1;
  END IF;
  IF r.id IS NOT NULL THEN
    v_joined := true;
    IF p_legacy_backup_id IS NOT NULL AND NOT (p_legacy_backup_id = ANY (r.legacy_backup_ids)) THEN
      UPDATE public.backup_runs SET legacy_backup_ids = array_append(legacy_backup_ids, p_legacy_backup_id), updated_at = now() WHERE id = r.id;
      IF r.status = 'verified' THEN PERFORM public.backup_stamp_legacy(r.id); END IF;
    END IF;
  ELSE
    INSERT INTO public.backup_runs (id, trigger_source, legacy_backup_ids, target_prefix)
    VALUES (v_id, left(COALESCE(NULLIF(p_source, ''), 'unknown'), 80),
            CASE WHEN p_legacy_backup_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p_legacy_backup_id] END,
            'runs/' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"') || '-' || left(v_id::text, 8) || '/')
    RETURNING * INTO r;
  END IF;
  IF r.status IN ('inventory','copying','manifest') OR r.restore_status IN ('pending','running') THEN
    PERFORM public.backup_arm_worker();
  END IF;
  RETURN jsonb_build_object('run_id', r.id, 'status', r.status, 'joined', v_joined, 'target_prefix', r.target_prefix);
END $$;

CREATE FUNCTION public.backup_cancel_run(p_run uuid, p_reason text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.backup_runs SET status = 'cancelled', completed_at = now(), updated_at = now(), lease_owner = NULL, lease_until = NULL,
         error = left('Abgebrochen: ' || COALESCE(p_reason, 'ohne Angabe'), 500)
   WHERE id = p_run AND status IN ('inventory','copying','manifest');
  RETURN FOUND;
END $$;

-- Paginierte Inventur: Schema-Abschnitte, alle Tabellen, alle Originale je Bucket (ohne den Sicherungs-Bucket).
CREATE FUNCTION public.backup_inventory_step(p_run uuid, p_limit integer DEFAULT 2000) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.backup_runs; cfg jsonb := public.backup_queue_config(); v_schemas text[]; v_excl text[];
        v_phase text; v_bucket text; v_name text; v_cnt integer; v_last text; v_lim integer := LEAST(GREATEST(COALESCE(p_limit, 2000), 1), 10000);
BEGIN
  SELECT * INTO r FROM public.backup_runs WHERE id = p_run AND status = 'inventory' FOR UPDATE;
  IF r.id IS NULL THEN RETURN true; END IF;
  v_schemas := ARRAY(SELECT jsonb_array_elements_text(cfg->'schemas'));
  v_excl := ARRAY(SELECT jsonb_array_elements_text(cfg->'exclude_buckets')) || 'backups'::text;
  v_phase := COALESCE(r.cursor->>'phase', 'schema');

  IF v_phase = 'schema' THEN
    INSERT INTO public.backup_run_items (run_id, kind, source_schema, source_name, dest_key)
    SELECT p_run, 'schema', 'catalog', s, r.target_prefix || 'schema/' || s
      FROM unnest(ARRAY['extensions','types','sequences','tables','constraints','indexes','views','functions','triggers','policies','grants']) s
    ON CONFLICT DO NOTHING;
    UPDATE public.backup_runs SET cursor = jsonb_build_object('phase', 'tables'), last_progress_at = now(), updated_at = now() WHERE id = p_run;
    RETURN false;
  ELSIF v_phase = 'tables' THEN
    INSERT INTO public.backup_run_items (run_id, kind, source_schema, source_name, dest_key, expected_size)
    SELECT p_run, 'table', n.nspname, c.relname, r.target_prefix || 'db/' || n.nspname || '/' || c.relname, pg_table_size(c.oid)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname = ANY (v_schemas)
     ORDER BY n.nspname, c.relname
    ON CONFLICT DO NOTHING;
    SELECT id INTO v_bucket FROM storage.buckets WHERE id <> ALL (v_excl) ORDER BY id LIMIT 1;
    UPDATE public.backup_runs SET cursor = jsonb_build_object('phase', 'objects', 'bucket', v_bucket, 'name', ''), last_progress_at = now(), updated_at = now() WHERE id = p_run;
    RETURN false;
  END IF;

  v_bucket := r.cursor->>'bucket';
  v_name := COALESCE(r.cursor->>'name', '');
  IF v_bucket IS NOT NULL THEN
    WITH page AS (
      SELECT o.name, public.backup_object_version(o.version, o.metadata, o.updated_at) AS tag,
             NULLIF(o.metadata->>'size', '')::bigint AS size
        FROM storage.objects o
       WHERE o.bucket_id = v_bucket AND o.name COLLATE "C" > v_name COLLATE "C"
         AND o.archived_at IS NULL AND NOT COALESCE(o.is_delete_marker, false)
       ORDER BY o.name COLLATE "C" LIMIT v_lim
    ), ins AS (
      INSERT INTO public.backup_run_items (run_id, kind, source_schema, source_name, object_version, dest_key, expected_size, reuse_sha256)
      SELECT p_run, 'object', v_bucket, p.name, p.tag, 'originals/' || v_bucket || '/' || p.name || '.__v/' || p.tag, p.size,
             (SELECT i.sha256 FROM public.backup_run_items i
               WHERE i.kind = 'object' AND i.status = 'verified' AND i.source_schema = v_bucket AND md5(i.source_name) = md5(p.name)
                 AND i.source_name = p.name AND i.object_version = p.tag AND i.size_bytes IS NOT DISTINCT FROM p.size
               ORDER BY i.id DESC LIMIT 1)
        FROM page p
      ON CONFLICT DO NOTHING
    )
    SELECT count(*), max(name COLLATE "C") INTO v_cnt, v_last FROM page;
    IF v_cnt >= v_lim THEN
      UPDATE public.backup_runs SET cursor = jsonb_build_object('phase', 'objects', 'bucket', v_bucket, 'name', v_last), last_progress_at = now(), updated_at = now() WHERE id = p_run;
      RETURN false;
    END IF;
    SELECT id INTO v_name FROM storage.buckets WHERE id > v_bucket AND id <> ALL (v_excl) ORDER BY id LIMIT 1;
    IF v_name IS NOT NULL THEN
      UPDATE public.backup_runs SET cursor = jsonb_build_object('phase', 'objects', 'bucket', v_name, 'name', ''), last_progress_at = now(), updated_at = now() WHERE id = p_run;
      RETURN false;
    END IF;
  END IF;

  UPDATE public.backup_runs
     SET status = 'copying', inventory_done_at = now(), cursor = '{}'::jsonb, last_progress_at = now(), updated_at = now(),
         items_total = (SELECT count(*) FROM public.backup_run_items WHERE run_id = p_run),
         bytes_total = COALESCE((SELECT sum(expected_size) FROM public.backup_run_items WHERE run_id = p_run AND kind = 'object'), 0)
   WHERE id = p_run;
  RETURN true;
END $$;

-- Eine Seite einer Tabelle als NDJSON, geordnet nach Primärschlüssel (Keyset), begrenzt nach Zeilen und Bytes.
CREATE FUNCTION public.backup_dump_table_page(p_schema text, p_table text, p_after jsonb, p_max_rows integer DEFAULT 5000, p_max_bytes integer DEFAULT 4194304) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_oid oid; v_pk text[]; v_types text[]; v_key text; v_order text; v_where text := ''; v_sql text; rec record;
        v_lines text[] := '{}'; v_bytes bigint := 0; v_rows integer := 0; v_last jsonb; v_done boolean := true;
        v_max_rows integer := LEAST(GREATEST(COALESCE(p_max_rows, 5000), 1), 20000);
        v_max_bytes integer := LEAST(GREATEST(COALESCE(p_max_bytes, 4194304), 1024), 16777216);
BEGIN
  IF NOT (to_jsonb(p_schema) <@ (public.backup_queue_config()->'schemas')) THEN
    RAISE EXCEPTION 'Schema % ist für die Sicherung nicht freigegeben', p_schema;
  END IF;
  SELECT c.oid INTO v_oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = p_schema AND c.relname = p_table AND c.relkind = 'r';
  IF v_oid IS NULL THEN
    RETURN jsonb_build_object('missing', true, 'ndjson', '', 'rows', 0, 'next', p_after, 'done', true, 'pk', NULL);
  END IF;
  SELECT array_agg(a.attname::text ORDER BY k.ord), array_agg(format_type(a.atttypid, a.atttypmod) ORDER BY k.ord)
    INTO v_pk, v_types
    FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
   WHERE i.indrelid = v_oid AND i.indisprimary;
  IF v_pk IS NULL THEN
    v_key := 'jsonb_build_array(t.ctid::text)';
    v_order := 't.ctid';
    IF p_after IS NOT NULL AND jsonb_typeof(p_after) = 'array' THEN v_where := format('WHERE t.ctid > %L::tid', p_after->>0); END IF;
  ELSE
    SELECT 'jsonb_build_array(' || string_agg(format('t.%I::text', c), ',' ORDER BY ord) || ')', string_agg(format('t.%I', c), ',' ORDER BY ord)
      INTO v_key, v_order FROM unnest(v_pk) WITH ORDINALITY u(c, ord);
    IF p_after IS NOT NULL AND jsonb_typeof(p_after) = 'array' THEN
      SELECT 'WHERE (' || v_order || ') > (' || string_agg(format('%L::%s', p_after->>((ord - 1)::int), v_types[ord]), ',' ORDER BY ord) || ')'
        INTO v_where FROM generate_subscripts(v_pk, 1) ord;
    END IF;
  END IF;
  v_sql := format('SELECT to_jsonb(t)::text AS j, %s AS k FROM %I.%I t %s ORDER BY %s LIMIT %s', v_key, p_schema, p_table, v_where, v_order, v_max_rows + 1);
  FOR rec IN EXECUTE v_sql LOOP
    IF v_rows >= v_max_rows OR (v_rows > 0 AND v_bytes + octet_length(rec.j) > v_max_bytes) THEN v_done := false; EXIT; END IF;
    v_lines := array_append(v_lines, rec.j);
    v_rows := v_rows + 1;
    v_bytes := v_bytes + octet_length(rec.j) + 1;
    v_last := rec.k;
  END LOOP;
  RETURN jsonb_build_object('ndjson', array_to_string(v_lines, E'\n'), 'rows', v_rows, 'next', COALESCE(v_last, p_after), 'done', v_done, 'pk', to_jsonb(v_pk));
END $$;

-- Schema-Katalog abschnittsweise (Definitionen als Text), ebenfalls paginiert.
CREATE FUNCTION public.backup_schema_page(p_section text, p_after jsonb, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_schemas text[] := ARRAY(SELECT jsonb_array_elements_text(public.backup_queue_config()->'schemas'));
        v_inner text; rec record; v_lines text[] := '{}'; v_rows integer := 0; v_last text; v_done boolean := true;
        v_lim integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 2000); v_after text := p_after->>0; v_bytes bigint := 0;
BEGIN
  v_inner := CASE p_section
    WHEN 'extensions' THEN $q$SELECT e.extname::text AS k, jsonb_build_object('name', e.extname, 'version', e.extversion, 'schema', e.extnamespace::regnamespace::text) AS j FROM pg_extension e$q$
    WHEN 'types' THEN $q$SELECT n.nspname || '.' || t.typname AS k, jsonb_build_object('schema', n.nspname, 'name', t.typname, 'labels', (SELECT jsonb_agg(en.enumlabel ORDER BY en.enumsortorder) FROM pg_enum en WHERE en.enumtypid = t.oid)) AS j FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typtype = 'e' AND n.nspname = ANY ($3)$q$
    WHEN 'sequences' THEN $q$SELECT s.schemaname || '.' || s.sequencename AS k, to_jsonb(s) AS j FROM pg_sequences s WHERE s.schemaname = ANY ($3)$q$
    WHEN 'tables' THEN $q$SELECT n.nspname || '.' || c.relname AS k, jsonb_build_object('schema', n.nspname, 'name', c.relname, 'kind', c.relkind, 'rls', c.relrowsecurity, 'force_rls', c.relforcerowsecurity,
        'columns', (SELECT jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'not_null', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid), 'identity', a.attidentity, 'generated', a.attgenerated) ORDER BY a.attnum)
                      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)) AS j
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname = ANY ($3)$q$
    WHEN 'constraints' THEN $q$SELECT n.nspname || '.' || c.relname || '.' || con.conname || '.' || con.oid AS k, jsonb_build_object('schema', n.nspname, 'table', c.relname, 'name', con.conname, 'type', con.contype, 'definition', pg_get_constraintdef(con.oid)) AS j
        FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ANY ($3)$q$
    WHEN 'indexes' THEN $q$SELECT i.schemaname || '.' || i.indexname AS k, jsonb_build_object('schema', i.schemaname, 'table', i.tablename, 'name', i.indexname, 'definition', i.indexdef) AS j FROM pg_indexes i WHERE i.schemaname = ANY ($3)$q$
    WHEN 'views' THEN $q$SELECT n.nspname || '.' || c.relname AS k, jsonb_build_object('schema', n.nspname, 'name', c.relname, 'kind', c.relkind, 'definition', pg_get_viewdef(c.oid, true)) AS j
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('v','m') AND n.nspname = ANY ($3)$q$
    WHEN 'functions' THEN $q$SELECT n.nspname || '.' || p.proname || '.' || p.oid AS k, jsonb_build_object('schema', n.nspname, 'name', p.proname, 'kind', p.prokind, 'arguments', pg_get_function_identity_arguments(p.oid),
        'definition', CASE WHEN p.prokind IN ('f','p') THEN pg_get_functiondef(p.oid) END) AS j
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = ANY ($3) AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')$q$
    WHEN 'triggers' THEN $q$SELECT n.nspname || '.' || c.relname || '.' || t.tgname AS k, jsonb_build_object('schema', n.nspname, 'table', c.relname, 'name', t.tgname, 'enabled', t.tgenabled, 'definition', pg_get_triggerdef(t.oid)) AS j
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE NOT t.tgisinternal AND n.nspname = ANY ($3)$q$
    WHEN 'policies' THEN $q$SELECT p.schemaname || '.' || p.tablename || '.' || p.policyname AS k, to_jsonb(p) AS j FROM pg_policies p WHERE p.schemaname = ANY ($3)$q$
    WHEN 'grants' THEN $q$SELECT n.nspname || '.' || c.relname AS k, jsonb_build_object('schema', n.nspname, 'table', c.relname, 'owner', pg_get_userbyid(c.relowner), 'acl', c.relacl::text) AS j
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','v','m','S') AND n.nspname = ANY ($3)$q$
  END;
  IF v_inner IS NULL THEN RAISE EXCEPTION 'Unbekannter Schema-Abschnitt %', p_section; END IF;
  FOR rec IN EXECUTE format('SELECT s.k, jsonb_build_object(''key'', s.k, ''def'', s.j)::text AS line FROM (%s) s WHERE ($1 IS NULL OR s.k COLLATE "C" > $1 COLLATE "C") ORDER BY s.k COLLATE "C" LIMIT $2', v_inner)
      USING v_after, v_lim + 1, v_schemas LOOP
    IF v_rows >= v_lim OR (v_rows > 0 AND v_bytes > 4194304) THEN v_done := false; EXIT; END IF;
    v_lines := array_append(v_lines, rec.line);
    v_rows := v_rows + 1;
    v_bytes := v_bytes + octet_length(rec.line) + 1;
    v_last := rec.k;
  END LOOP;
  RETURN jsonb_build_object('ndjson', array_to_string(v_lines, E'\n'), 'rows', v_rows, 'next', CASE WHEN v_last IS NULL THEN p_after ELSE jsonb_build_array(v_last) END, 'done', v_done, 'pk', jsonb_build_array('key'));
END $$;

-- Arbeit reservieren (Lease). Mehrere Worker erhalten nie denselben Eintrag (FOR UPDATE SKIP LOCKED).
CREATE FUNCTION public.backup_claim_work(p_owner text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cfg jsonb := public.backup_queue_config(); r public.backup_runs; v_items jsonb; v_n integer;
        v_lease interval := make_interval(secs => LEAST(GREATEST(COALESCE((cfg->>'lease_seconds')::int, 300), 60), 1800));
        v_max_items integer := LEAST(GREATEST(COALESCE((cfg->>'max_items')::int, 25), 1), 200);
        v_max_bytes bigint := LEAST(GREATEST(COALESCE((cfg->>'max_bytes')::bigint, 41943040), 1048576), 104857600);
        v_cfg jsonb;
BEGIN
  IF COALESCE(p_owner, '') = '' THEN RAISE EXCEPTION 'owner fehlt'; END IF;
  v_cfg := jsonb_build_object('max_bytes', v_max_bytes, 'page_rows', COALESCE((cfg->>'page_rows')::int, 5000), 'page_bytes', COALESCE((cfg->>'page_bytes')::int, 4194304));
  SELECT * INTO r FROM public.backup_runs WHERE status IN ('copying','manifest') LIMIT 1;

  IF r.id IS NOT NULL AND r.status = 'copying' THEN
    WITH c AS (
      SELECT id, GREATEST(COALESCE(expected_size, 0), 65536) AS sz FROM public.backup_run_items
       WHERE run_id = r.id AND (status = 'pending' OR (status = 'leased' AND lease_until < now())) AND next_attempt_at <= now()
       ORDER BY id LIMIT v_max_items FOR UPDATE SKIP LOCKED
    ), pick AS (
      SELECT id FROM (SELECT id, sum(sz) OVER (ORDER BY id) AS cum, row_number() OVER (ORDER BY id) AS rn FROM c) q WHERE cum <= v_max_bytes OR rn = 1
    ), upd AS (
      UPDATE public.backup_run_items i SET status = 'leased', lease_owner = p_owner, lease_until = now() + v_lease, updated_at = now()
        FROM pick WHERE i.id = pick.id
      RETURNING i.id, i.kind, i.source_schema, i.source_name, i.object_version, i.dest_key, i.expected_size, i.reuse_sha256, i.progress, i.part_count
    )
    SELECT jsonb_agg(to_jsonb(upd) ORDER BY upd.id) INTO v_items FROM upd;
    IF v_items IS NOT NULL THEN
      RETURN jsonb_build_object('mode', 'copy', 'run', jsonb_build_object('id', r.id, 'target_prefix', r.target_prefix), 'items', v_items, 'config', v_cfg);
    END IF;
    IF EXISTS (SELECT 1 FROM public.backup_run_items WHERE run_id = r.id AND status IN ('pending','leased')) THEN
      RETURN jsonb_build_object('mode', 'wait');
    END IF;
    SELECT count(*) INTO v_n FROM public.backup_run_items WHERE run_id = r.id AND status = 'failed';
    IF v_n > 0 THEN
      UPDATE public.backup_runs SET status = 'failed', completed_at = now(), updated_at = now(),
             error = format('%s Einträge endgültig fehlgeschlagen – Sicherung nicht vollständig', v_n)
       WHERE id = r.id AND status = 'copying';
      PERFORM public.backup_monitor();
      RETURN jsonb_build_object('mode', 'idle');
    END IF;
    UPDATE public.backup_runs SET status = 'manifest', lease_owner = NULL, lease_until = NULL, last_progress_at = now(), updated_at = now()
     WHERE id = r.id AND status = 'copying';
    SELECT * INTO r FROM public.backup_runs WHERE id = r.id;
  END IF;

  IF r.id IS NOT NULL AND r.status = 'manifest' THEN
    UPDATE public.backup_runs SET lease_owner = p_owner, lease_until = now() + v_lease, updated_at = now()
     WHERE id = r.id AND status = 'manifest' AND (lease_until IS NULL OR lease_until < now() OR lease_owner = p_owner);
    IF FOUND THEN
      RETURN jsonb_build_object('mode', 'manifest', 'run', jsonb_build_object('id', r.id, 'target_prefix', r.target_prefix, 'started_at', r.started_at), 'config', v_cfg);
    END IF;
    RETURN jsonb_build_object('mode', 'wait');
  END IF;
  IF r.id IS NOT NULL THEN RETURN jsonb_build_object('mode', 'wait'); END IF;

  SELECT * INTO r FROM public.backup_runs WHERE status = 'verified' AND restore_status IN ('pending','running') ORDER BY verified_at LIMIT 1;
  IF r.id IS NULL THEN RETURN jsonb_build_object('mode', 'idle'); END IF;
  WITH c AS (
    SELECT id, CASE WHEN restore_mode = 'head' THEN 8192 ELSE GREATEST(COALESCE(size_bytes, 0), 65536) END AS sz FROM public.backup_run_items
     WHERE run_id = r.id AND (restore_status = 'pending' OR (restore_status = 'leased' AND restore_lease_until < now()))
     ORDER BY id LIMIT v_max_items * 4 FOR UPDATE SKIP LOCKED
  ), pick AS (
    SELECT id FROM (SELECT id, sum(sz) OVER (ORDER BY id) AS cum, row_number() OVER (ORDER BY id) AS rn FROM c) q WHERE cum <= v_max_bytes OR rn = 1
  ), upd AS (
    UPDATE public.backup_run_items i SET restore_status = 'leased', restore_owner = p_owner, restore_lease_until = now() + v_lease, updated_at = now()
      FROM pick WHERE i.id = pick.id
    RETURNING i.id, i.kind, i.source_schema, i.source_name, i.restore_mode, i.restore_detail
  )
  SELECT jsonb_agg(to_jsonb(upd) ORDER BY upd.id) INTO v_items FROM upd;
  IF v_items IS NOT NULL THEN
    UPDATE public.backup_runs SET restore_status = 'running', restore_started_at = COALESCE(restore_started_at, now()), updated_at = now() WHERE id = r.id;
    RETURN jsonb_build_object('mode', 'restore', 'run', jsonb_build_object('id', r.id, 'target_prefix', r.target_prefix, 'manifest_key', r.manifest_key,
      'manifest_sha256', r.manifest_sha256, 'manifest_checked', COALESCE(r.restore_report->'manifest'->>'ok', '') = 'true', 'items_total', r.items_total), 'items', v_items, 'config', v_cfg);
  END IF;
  IF EXISTS (SELECT 1 FROM public.backup_run_items WHERE run_id = r.id AND restore_status IN ('pending','leased')) THEN
    RETURN jsonb_build_object('mode', 'wait');
  END IF;
  PERFORM public.backup_restore_finish(r.id);
  RETURN jsonb_build_object('mode', 'idle');
END $$;

CREATE FUNCTION public.backup_item_part(p_item bigint, p_owner text, p_part jsonb, p_next jsonb, p_done boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE it public.backup_run_items; v_lease interval := make_interval(secs => LEAST(GREATEST(COALESCE((public.backup_queue_config()->>'lease_seconds')::int, 300), 60), 1800));
BEGIN
  SELECT * INTO it FROM public.backup_run_items WHERE id = p_item FOR UPDATE;
  IF it.id IS NULL OR it.status <> 'leased' OR it.lease_owner IS DISTINCT FROM p_owner OR it.kind = 'object' THEN RETURN false; END IF;
  IF p_part IS NOT NULL THEN
    IF COALESCE(p_part->>'sha256', '') !~ '^[0-9a-f]{64}$' OR (p_part->>'part_no')::int < 1 THEN RAISE EXCEPTION 'Ungültiger Teil'; END IF;
    INSERT INTO public.backup_run_parts (item_id, part_no, run_id, dest_key, size_bytes, sha256, row_count)
    VALUES (it.id, (p_part->>'part_no')::int, it.run_id, p_part->>'key', (p_part->>'size')::bigint, p_part->>'sha256', COALESCE((p_part->>'rows')::int, 0))
    ON CONFLICT (item_id, part_no) DO UPDATE SET dest_key = EXCLUDED.dest_key, size_bytes = EXCLUDED.size_bytes, sha256 = EXCLUDED.sha256, row_count = EXCLUDED.row_count, verified_at = now();
  END IF;
  UPDATE public.backup_run_items i
     SET progress = i.progress || jsonb_build_object('after', p_next)
                    || CASE WHEN p_part IS NOT NULL THEN jsonb_build_object('part', (p_part->>'part_no')::int, 'pk', p_part->'pk') ELSE '{}'::jsonb END,
         size_bytes = s.bytes, row_count = s.row_count, part_count = s.n,
         status = CASE WHEN p_done AND s.n > 0 THEN 'verified' ELSE 'leased' END,
         sha256 = CASE WHEN p_done AND s.n > 0 THEN s.tree END,
         verify_mode = CASE WHEN p_done AND s.n > 0 THEN 'readback' END,
         verified_at = CASE WHEN p_done AND s.n > 0 THEN now() END,
         lease_owner = CASE WHEN p_done AND s.n > 0 THEN NULL ELSE i.lease_owner END,
         lease_until = CASE WHEN p_done AND s.n > 0 THEN NULL ELSE now() + v_lease END,
         last_error = NULL, updated_at = now()
    FROM (SELECT COALESCE(sum(size_bytes), 0) AS bytes, COALESCE(sum(row_count), 0) AS row_count, count(*)::int AS n,
                 encode(sha256(convert_to(COALESCE(string_agg(sha256, '' ORDER BY part_no), ''), 'UTF8')), 'hex') AS tree
            FROM public.backup_run_parts WHERE item_id = it.id) s
   WHERE i.id = it.id;
  UPDATE public.backup_runs SET last_progress_at = now() WHERE id = it.run_id;
  RETURN true;
END $$;

CREATE FUNCTION public.backup_item_fail(p_item bigint, p_owner text, p_error text, p_fatal boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE it public.backup_run_items; v_max integer := LEAST(GREATEST(COALESCE((public.backup_queue_config()->>'max_attempts')::int, 8), 1), 50);
BEGIN
  SELECT * INTO it FROM public.backup_run_items WHERE id = p_item FOR UPDATE;
  IF it.id IS NULL OR it.status <> 'leased' OR it.lease_owner IS DISTINCT FROM p_owner THEN RETURN false; END IF;
  UPDATE public.backup_run_items
     SET attempts = it.attempts + 1,
         status = CASE WHEN COALESCE(p_fatal, false) OR it.attempts + 1 >= v_max THEN 'failed' ELSE 'pending' END,
         next_attempt_at = now() + make_interval(secs => LEAST(30 * power(2, LEAST(it.attempts, 10))::int, 1800)),
         last_error = left(COALESCE(p_error, 'unbekannter Fehler'), 1000), lease_owner = NULL, lease_until = NULL, updated_at = now()
   WHERE id = it.id;
  RETURN true;
END $$;

CREATE FUNCTION public.backup_item_done(p_item bigint, p_owner text, p_size bigint, p_sha256 text, p_mode text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE it public.backup_run_items; v_tag text; v_found boolean;
BEGIN
  SELECT * INTO it FROM public.backup_run_items WHERE id = p_item FOR UPDATE;
  IF it.id IS NULL OR it.status <> 'leased' OR it.lease_owner IS DISTINCT FROM p_owner OR it.kind <> 'object' THEN RETURN 'lost'; END IF;
  IF COALESCE(p_sha256, '') !~ '^[0-9a-f]{64}$' OR p_size IS NULL OR p_mode NOT IN ('readback','head-reuse') THEN RAISE EXCEPTION 'Ungültiger Nachweis'; END IF;
  SELECT true, public.backup_object_version(o.version, o.metadata, o.updated_at) INTO v_found, v_tag FROM storage.objects o
   WHERE o.bucket_id = it.source_schema AND o.name COLLATE "C" = it.source_name COLLATE "C" AND o.archived_at IS NULL AND NOT COALESCE(o.is_delete_marker, false) LIMIT 1;
  IF NOT COALESCE(v_found, false) THEN
    UPDATE public.backup_run_items SET status = 'source_gone', verified_at = now(), lease_owner = NULL, lease_until = NULL,
           last_error = 'Quelle während der Sicherung gelöscht', updated_at = now() WHERE id = it.id;
    RETURN 'gone';
  END IF;
  IF v_tag IS DISTINCT FROM it.object_version THEN
    PERFORM public.backup_item_fail(p_item, p_owner, 'Quelle während der Sicherung geändert – mit neuer Version erneut eingereiht');
    UPDATE public.backup_run_items SET object_version = v_tag, dest_key = 'originals/' || source_schema || '/' || source_name || '.__v/' || v_tag,
           reuse_sha256 = NULL, next_attempt_at = now() WHERE id = it.id AND status = 'pending';
    RETURN 'requeued';
  END IF;
  UPDATE public.backup_run_items SET status = 'verified', size_bytes = p_size, sha256 = p_sha256, verify_mode = p_mode, verified_at = now(),
         lease_owner = NULL, lease_until = NULL, last_error = NULL, updated_at = now() WHERE id = it.id;
  UPDATE public.backup_runs SET last_progress_at = now() WHERE id = it.run_id;
  RETURN 'ok';
END $$;

CREATE FUNCTION public.backup_item_gone(p_item bigint, p_owner text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE it public.backup_run_items; v_exists boolean;
BEGIN
  SELECT * INTO it FROM public.backup_run_items WHERE id = p_item FOR UPDATE;
  IF it.id IS NULL OR it.status <> 'leased' OR it.lease_owner IS DISTINCT FROM p_owner THEN RETURN 'lost'; END IF;
  IF it.kind = 'object' THEN
    v_exists := EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = it.source_schema AND o.name COLLATE "C" = it.source_name COLLATE "C"
                           AND o.archived_at IS NULL AND NOT COALESCE(o.is_delete_marker, false));
  ELSIF it.kind = 'table' THEN
    v_exists := EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = it.source_schema AND c.relname = it.source_name AND c.relkind = 'r');
  ELSE
    v_exists := true;
  END IF;
  IF v_exists THEN
    PERFORM public.backup_item_fail(p_item, p_owner, 'Quelle ist vorhanden, konnte aber nicht gelesen werden');
    RETURN 'retry';
  END IF;
  UPDATE public.backup_run_items SET status = 'source_gone', verified_at = now(), lease_owner = NULL, lease_until = NULL,
         last_error = 'Quelle während der Sicherung gelöscht', updated_at = now() WHERE id = it.id;
  RETURN 'gone';
END $$;

CREATE FUNCTION public.backup_release(p_owner text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_n integer; v_m integer;
BEGIN
  UPDATE public.backup_run_items SET status = 'pending', lease_owner = NULL, lease_until = NULL, updated_at = now() WHERE status = 'leased' AND lease_owner = p_owner;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.backup_run_items SET restore_status = 'pending', restore_owner = NULL, restore_lease_until = NULL, updated_at = now() WHERE restore_status = 'leased' AND restore_owner = p_owner;
  GET DIAGNOSTICS v_m = ROW_COUNT;
  UPDATE public.backup_runs SET lease_owner = NULL, lease_until = NULL WHERE lease_owner = p_owner;
  RETURN v_n + v_m;
END $$;

CREATE FUNCTION public.backup_manifest_page(p_run uuid, p_after bigint, p_limit integer DEFAULT 500) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(s.e ORDER BY s.id), '[]'::jsonb) FROM (
    SELECT i.id, jsonb_build_object('id', i.id, 'kind', i.kind, 'schema', i.source_schema, 'name', i.source_name, 'version', i.object_version,
             'key', i.dest_key, 'status', i.status, 'size', i.size_bytes, 'sha256', i.sha256, 'rows', i.row_count, 'verify', i.verify_mode, 'pk', i.progress->'pk',
             'parts', (SELECT jsonb_agg(jsonb_build_object('n', p.part_no, 'key', p.dest_key, 'size', p.size_bytes, 'sha256', p.sha256, 'rows', p.row_count) ORDER BY p.part_no)
                         FROM public.backup_run_parts p WHERE p.item_id = i.id)) AS e
      FROM public.backup_run_items i WHERE i.run_id = p_run AND i.id > COALESCE(p_after, 0)
     ORDER BY i.id LIMIT LEAST(GREATEST(COALESCE(p_limit, 500), 1), 2000)) s;
$$;

-- Abschluss nur bei 100 %: jeder Eintrag zurückgelesen und geprüft (oder Quelle nachweislich gelöscht), Manifest geprüft.
CREATE FUNCTION public.backup_finish_run(p_run uuid, p_owner text, p_manifest_key text, p_manifest_sha256 text, p_manifest_size bigint, p_entries integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.backup_runs; v_total integer; v_open integer; v_bad integer; v_sample integer; v_reason text;
BEGIN
  SELECT * INTO r FROM public.backup_runs WHERE id = p_run FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'manifest' OR r.lease_owner IS DISTINCT FROM p_owner THEN RETURN jsonb_build_object('ok', false, 'reason', 'lease'); END IF;
  SELECT count(*), count(*) FILTER (WHERE status NOT IN ('verified','source_gone')) INTO v_total, v_open FROM public.backup_run_items WHERE run_id = p_run;
  SELECT count(*) INTO v_bad FROM public.backup_run_items i WHERE i.run_id = p_run AND i.status = 'verified'
     AND ((i.kind <> 'object' AND (i.part_count < 1 OR i.part_count <> (SELECT count(*) FROM public.backup_run_parts p WHERE p.item_id = i.id)))
          OR COALESCE(i.sha256, '') !~ '^[0-9a-f]{64}$' OR i.size_bytes IS NULL);
  v_reason := CASE WHEN v_total = 0 THEN 'keine Einträge'
                   WHEN v_open > 0 THEN format('%s Einträge nicht geprüft', v_open)
                   WHEN v_bad > 0 THEN format('%s Einträge ohne vollständigen Nachweis', v_bad)
                   WHEN p_entries IS DISTINCT FROM v_total THEN format('Manifest nennt %s statt %s Einträge', p_entries, v_total)
                   WHEN COALESCE(p_manifest_sha256, '') !~ '^[0-9a-f]{64}$' OR COALESCE(p_manifest_key, '') = '' THEN 'Manifest ohne Prüfsumme' END;
  IF v_reason IS NOT NULL THEN
    UPDATE public.backup_runs SET status = 'failed', completed_at = now(), updated_at = now(), lease_owner = NULL, lease_until = NULL,
           error = 'Abschlussprüfung nicht bestanden: ' || v_reason WHERE id = p_run;
    PERFORM public.backup_monitor();
    RETURN jsonb_build_object('ok', false, 'reason', v_reason);
  END IF;
  v_sample := LEAST(GREATEST(COALESCE((public.backup_queue_config()->>'restore_object_sample')::int, 200), 0), 100000);
  UPDATE public.backup_run_items i
     SET restore_status = 'pending',
         restore_mode = CASE WHEN i.kind <> 'object' THEN 'full'
                             WHEN i.id IN (SELECT s.id FROM public.backup_run_items s WHERE s.run_id = p_run AND s.kind = 'object' AND s.status = 'verified'
                                            ORDER BY md5(s.id::text || p_run::text) LIMIT v_sample) THEN 'full' ELSE 'head' END
   WHERE i.run_id = p_run AND i.status = 'verified';
  UPDATE public.backup_runs
     SET status = 'verified', verified_at = now(), completed_at = now(), updated_at = now(), last_progress_at = now(), lease_owner = NULL, lease_until = NULL,
         manifest_key = p_manifest_key, manifest_sha256 = p_manifest_sha256, manifest_size = p_manifest_size, items_total = v_total, error = NULL,
         bytes_total = COALESCE((SELECT sum(size_bytes) FROM public.backup_run_items WHERE run_id = p_run AND status = 'verified'), 0),
         restore_status = 'pending'
   WHERE id = p_run;
  PERFORM public.backup_stamp_legacy(p_run);
  PERFORM public.backup_monitor();
  RETURN jsonb_build_object('ok', true, 'entries', v_total);
END $$;

CREATE FUNCTION public.backup_fail_run(p_run uuid, p_owner text, p_error text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.backup_runs SET status = 'failed', completed_at = now(), updated_at = now(), lease_owner = NULL, lease_until = NULL, error = left(COALESCE(p_error, 'unbekannter Fehler'), 1000)
   WHERE id = p_run AND status = 'manifest' AND lease_owner = p_owner;
  IF FOUND THEN PERFORM public.backup_monitor(); RETURN true; END IF;
  RETURN false;
END $$;

-- Wiederherstellungstest (liest nur aus dem Ziel; schreibt ausschließlich diese Prüfspalten).
CREATE FUNCTION public.backup_restore_manifest(p_run uuid, p_ok boolean, p_detail jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.backup_runs
     SET restore_report = COALESCE(restore_report, '{}'::jsonb) || jsonb_build_object('manifest', COALESCE(p_detail, '{}'::jsonb) || jsonb_build_object('ok', COALESCE(p_ok, false), 'checked_at', now())),
         restore_status = CASE WHEN COALESCE(p_ok, false) THEN restore_status ELSE 'failed' END,
         restore_finished_at = CASE WHEN COALESCE(p_ok, false) THEN restore_finished_at ELSE now() END,
         last_progress_at = now(), updated_at = now()
   WHERE id = p_run AND status = 'verified' AND restore_status IN ('pending','running');
  IF NOT COALESCE(p_ok, false) THEN PERFORM public.backup_monitor(); END IF;
END $$;

CREATE FUNCTION public.backup_restore_progress(p_item bigint, p_owner text, p_detail jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_lease interval := make_interval(secs => LEAST(GREATEST(COALESCE((public.backup_queue_config()->>'lease_seconds')::int, 300), 60), 1800)); v_run uuid;
BEGIN
  UPDATE public.backup_run_items SET restore_detail = p_detail, restore_lease_until = now() + v_lease, updated_at = now()
   WHERE id = p_item AND restore_status = 'leased' AND restore_owner = p_owner RETURNING run_id INTO v_run;
  IF v_run IS NULL THEN RETURN false; END IF;
  UPDATE public.backup_runs SET last_progress_at = now() WHERE id = v_run;
  RETURN true;
END $$;

CREATE FUNCTION public.backup_restore_result(p_item bigint, p_owner text, p_ok boolean, p_detail jsonb, p_retry boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE it public.backup_run_items;
BEGIN
  SELECT * INTO it FROM public.backup_run_items WHERE id = p_item FOR UPDATE;
  IF it.id IS NULL OR it.restore_status <> 'leased' OR it.restore_owner IS DISTINCT FROM p_owner THEN RETURN false; END IF;
  UPDATE public.backup_run_items
     SET restore_status = CASE WHEN COALESCE(p_ok, false) THEN 'passed' WHEN COALESCE(p_retry, false) AND it.restore_attempts + 1 < 5 THEN 'pending' ELSE 'failed' END,
         restore_attempts = it.restore_attempts + CASE WHEN COALESCE(p_ok, false) THEN 0 ELSE 1 END,
         restore_detail = p_detail, restore_owner = NULL, restore_lease_until = NULL, updated_at = now()
   WHERE id = it.id;
  UPDATE public.backup_runs SET last_progress_at = now() WHERE id = it.run_id;
  RETURN true;
END $$;

CREATE FUNCTION public.backup_restore_finish(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.backup_runs; v_report jsonb; v_failed integer; v_open integer; v_ok boolean;
BEGIN
  SELECT * INTO r FROM public.backup_runs WHERE id = p_run FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'verified' OR r.restore_status NOT IN ('pending','running') THEN RETURN NULL; END IF;
  SELECT count(*) FILTER (WHERE restore_status = 'failed'), count(*) FILTER (WHERE restore_status IN ('pending','leased','not_started') AND status = 'verified')
    INTO v_failed, v_open FROM public.backup_run_items WHERE run_id = p_run;
  IF v_open > 0 THEN RETURN NULL; END IF;
  v_ok := v_failed = 0 AND COALESCE(r.restore_report->'manifest'->>'ok', '') = 'true';
  SELECT jsonb_build_object(
      'result', CASE WHEN v_ok THEN 'bestanden' ELSE 'nicht bestanden' END,
      'checked_at', now(), 'started_at', r.restore_started_at, 'run_id', r.id, 'target_prefix', r.target_prefix,
      'environment', 'Abgeschotteter Prüflauf: nur lesender Zugriff auf das Sicherungsziel, Daten ausschließlich im Arbeitsspeicher, kein Schreibzugriff auf Produktivtabellen oder -dateien, keine ausgehenden Nachrichten.',
      'entries_total', count(*), 'entries_passed', count(*) FILTER (WHERE restore_status = 'passed'), 'entries_failed', v_failed,
      'source_gone', count(*) FILTER (WHERE status = 'source_gone'),
      'tables', count(*) FILTER (WHERE kind = 'table' AND restore_status = 'passed'),
      'schema_sections', count(*) FILTER (WHERE kind = 'schema' AND restore_status = 'passed'),
      'table_rows_expected', COALESCE(sum(row_count) FILTER (WHERE kind = 'table'), 0),
      'table_rows_restored', COALESCE(sum((restore_detail->>'rows')::bigint) FILTER (WHERE kind = 'table'), 0),
      'parts_read', COALESCE(sum((restore_detail->>'parts')::bigint) FILTER (WHERE kind <> 'object'), 0),
      'objects_total', count(*) FILTER (WHERE kind = 'object' AND status = 'verified'),
      'objects_content_checked', count(*) FILTER (WHERE kind = 'object' AND restore_mode = 'full' AND restore_status = 'passed'),
      'objects_presence_checked', count(*) FILTER (WHERE kind = 'object' AND restore_mode = 'head' AND restore_status = 'passed'),
      'bytes_read', COALESCE(sum((restore_detail->>'bytes')::bigint), 0),
      'failures', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'name', f.source_schema || '/' || left(f.source_name, 200), 'error', f.restore_detail->>'error') ORDER BY f.id)
                              FROM (SELECT * FROM public.backup_run_items WHERE run_id = p_run AND restore_status = 'failed' ORDER BY id LIMIT 50) f), '[]'::jsonb))
    INTO v_report FROM public.backup_run_items WHERE run_id = p_run;
  UPDATE public.backup_runs SET restore_status = CASE WHEN v_ok THEN 'passed' ELSE 'failed' END, restore_finished_at = now(), updated_at = now(), last_progress_at = now(),
         restore_report = COALESCE(restore_report, '{}'::jsonb) || v_report WHERE id = p_run;
  PERFORM public.backup_monitor();
  RETURN v_report;
END $$;

-- Überwachung: Fehler, Stillstand, mehr als 24 Stunden ohne geprüfte Sicherung. Je Anlass genau eine Meldung.
CREATE FUNCTION public.backup_monitor() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cfg jsonb := public.backup_queue_config(); v_stall interval := make_interval(mins => LEAST(GREATEST(COALESCE((cfg->>'stall_minutes')::int, 30), 5), 720));
        v_day text := to_char(now() AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD'); v_last timestamptz; v_keys text[] := '{}'; r record; v_needs_worker boolean;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('backup_monitor')) THEN RETURN jsonb_build_object('skipped', true); END IF;
  SELECT max(verified_at) INTO v_last FROM public.backup_runs WHERE status = 'verified';
  v_needs_worker := EXISTS (SELECT 1 FROM public.backup_runs WHERE status IN ('inventory','copying','manifest') OR (status = 'verified' AND restore_status IN ('pending','running')));
  IF v_needs_worker THEN
    BEGIN PERFORM public.backup_arm_worker(); EXCEPTION WHEN OTHERS THEN RAISE WARNING 'backup_monitor: %', SQLERRM; END;
  END IF;

  FOR r IN SELECT id, error, completed_at FROM public.backup_runs
            WHERE status = 'failed' AND completed_at > now() - interval '7 days' AND completed_at > COALESCE(v_last, '-infinity') LOOP
    v_keys := v_keys || ('run-failed:' || r.id);
    INSERT INTO public.backup_alerts (dedupe_key, kind, run_id, message)
    VALUES ('run-failed:' || r.id, 'run_failed', r.id, 'Hetzner-Sicherung fehlgeschlagen: ' || COALESCE(r.error, 'ohne Angabe')) ON CONFLICT (dedupe_key) DO NOTHING;
  END LOOP;
  FOR r IN SELECT id, status, last_progress_at FROM public.backup_runs WHERE status IN ('inventory','copying','manifest') AND last_progress_at < now() - v_stall LOOP
    v_keys := v_keys || ('stalled:' || r.id || ':' || v_day);
    INSERT INTO public.backup_alerts (dedupe_key, kind, run_id, message)
    VALUES ('stalled:' || r.id || ':' || v_day, 'stalled', r.id, format('Hetzner-Sicherung steht still: seit %s kein Fortschritt (Phase %s).', to_char(r.last_progress_at AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY HH24:MI'), r.status))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END LOOP;
  FOR r IN SELECT id, restore_status, last_progress_at, restore_report FROM public.backup_runs WHERE status = 'verified'
              AND (restore_status = 'failed' OR (restore_status IN ('pending','running') AND last_progress_at < now() - v_stall))
              AND verified_at = v_last LOOP
    IF r.restore_status = 'failed' THEN
      v_keys := v_keys || ('restore-failed:' || r.id);
      INSERT INTO public.backup_alerts (dedupe_key, kind, run_id, message)
      VALUES ('restore-failed:' || r.id, 'restore_failed', r.id, 'Wiederherstellungstest der Hetzner-Sicherung nicht bestanden. Details stehen im Prüfprotokoll des Laufs.') ON CONFLICT (dedupe_key) DO NOTHING;
    ELSE
      v_keys := v_keys || ('restore-stalled:' || r.id || ':' || v_day);
      INSERT INTO public.backup_alerts (dedupe_key, kind, run_id, message)
      VALUES ('restore-stalled:' || r.id || ':' || v_day, 'restore_stalled', r.id, 'Wiederherstellungstest der Hetzner-Sicherung steht still.') ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  END LOOP;
  IF v_last IS NULL OR v_last < now() - interval '24 hours' THEN
    v_keys := v_keys || ('no-verified:' || v_day);
    INSERT INTO public.backup_alerts (dedupe_key, kind, message)
    VALUES ('no-verified:' || v_day, 'no_verified_backup',
            CASE WHEN v_last IS NULL THEN 'Es gibt noch keine vollständig geprüfte Hetzner-Sicherung.'
                 ELSE format('Seit mehr als 24 Stunden keine vollständig geprüfte Hetzner-Sicherung (letzte: %s).', to_char(v_last AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY HH24:MI')) END)
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  UPDATE public.backup_alerts SET resolved_at = now(), mail_status = CASE WHEN mail_status = 'pending' THEN 'skipped' ELSE mail_status END
   WHERE resolved_at IS NULL AND dedupe_key <> ALL (v_keys);
  UPDATE public.backup_alerts SET mail_status = 'pending' WHERE mail_status = 'failed' AND mail_attempts < 3 AND resolved_at IS NULL;
  IF EXISTS (SELECT 1 FROM public.backup_alerts WHERE mail_status = 'pending' AND resolved_at IS NULL) THEN
    PERFORM public.backup_post('alerts', 1);
  END IF;
  RETURN jsonb_build_object('open', cardinality(v_keys), 'last_verified_at', v_last);
END $$;

CREATE FUNCTION public.backup_alert_claim() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH c AS (
    UPDATE public.backup_alerts a SET mail_status = 'sending', mail_attempts = a.mail_attempts + 1
     WHERE a.id IN (SELECT id FROM public.backup_alerts WHERE mail_status = 'pending' AND resolved_at IS NULL ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING a.id, a.dedupe_key, a.kind, a.run_id, a.message, a.created_at)
  SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM c;
$$;

CREATE FUNCTION public.backup_alert_result(p_id uuid, p_status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_status NOT IN ('sent','failed','uncertain') THEN RAISE EXCEPTION 'Ungültiger Status'; END IF;
  UPDATE public.backup_alerts SET mail_status = p_status, mail_sent_at = CASE WHEN p_status = 'sent' THEN now() END WHERE id = p_id AND mail_status = 'sending';
  RETURN FOUND;
END $$;

-- Taktgeber: Inventur direkt in der Datenbank, danach begrenzte Zahl von Arbeitern anstoßen; ohne Arbeit schaltet er sich ab.
CREATE FUNCTION public.backup_dispatch() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cfg jsonb := public.backup_queue_config(); r public.backup_runs; v_start timestamptz := clock_timestamp(); v_done boolean; v_steps integer := 0;
        v_workers integer := LEAST(GREATEST(COALESCE((cfg->>'workers')::int, 4), 1), 8); v_posted integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('backup_dispatch')) THEN RETURN jsonb_build_object('skipped', true); END IF;
  SELECT * INTO r FROM public.backup_runs WHERE status IN ('inventory','copying','manifest') LIMIT 1;
  IF r.id IS NOT NULL AND r.status = 'inventory' THEN
    LOOP
      v_done := public.backup_inventory_step(r.id, 2000);
      v_steps := v_steps + 1;
      EXIT WHEN v_done OR v_steps >= 200 OR clock_timestamp() - v_start > interval '20 seconds';
    END LOOP;
    SELECT * INTO r FROM public.backup_runs WHERE id = r.id;
  END IF;
  IF r.id IS NOT NULL AND r.status = 'copying' THEN
    v_posted := v_workers;
  ELSIF r.id IS NOT NULL AND r.status = 'manifest' THEN
    v_posted := 1;
  ELSIF r.id IS NULL AND EXISTS (SELECT 1 FROM public.backup_runs WHERE status = 'verified' AND restore_status IN ('pending','running')) THEN
    v_posted := v_workers;
  END IF;
  IF v_posted > 0 THEN
    IF NOT public.backup_post('work', v_posted) THEN v_posted := 0; END IF;
  ELSIF r.id IS NULL THEN
    PERFORM public.backup_disarm_worker();
  END IF;
  PERFORM public.backup_monitor();
  RETURN jsonb_build_object('run_id', r.id, 'status', r.status, 'inventory_steps', v_steps, 'workers', v_posted);
END $$;

-- Lesefassade für Administratoren (Dashboard-Warnung). Andere Rollen erhalten nichts.
CREATE FUNCTION public.backup_health() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN (SELECT public.is_admin()) THEN jsonb_build_object(
    'last_verified_at', (SELECT max(verified_at) FROM public.backup_runs WHERE status = 'verified'),
    'last_restore', (SELECT jsonb_build_object('run_id', id, 'status', restore_status, 'finished_at', restore_finished_at) FROM public.backup_runs WHERE status = 'verified' ORDER BY verified_at DESC LIMIT 1),
    'active', (SELECT jsonb_build_object('id', r.id, 'status', r.status, 'started_at', r.started_at, 'last_progress_at', r.last_progress_at, 'items_total', r.items_total,
                 'items_done', (SELECT count(*) FROM public.backup_run_items i WHERE i.run_id = r.id AND i.status IN ('verified','source_gone')),
                 'items_failed', (SELECT count(*) FROM public.backup_run_items i WHERE i.run_id = r.id AND i.status = 'failed'))
                 FROM public.backup_runs r WHERE r.status IN ('inventory','copying','manifest') LIMIT 1),
    'alerts', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', kind, 'message', message, 'created_at', created_at) ORDER BY created_at DESC) FROM public.backup_alerts WHERE resolved_at IS NULL), '[]'::jsonb),
    'level', CASE WHEN EXISTS (SELECT 1 FROM public.backup_alerts WHERE resolved_at IS NULL)
                    OR COALESCE((SELECT max(verified_at) FROM public.backup_runs WHERE status = 'verified'), '-infinity') < now() - interval '24 hours'
                  THEN 'critical' ELSE 'ok' END) END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'backup_queue_config()', 'backup_object_version(text, jsonb, timestamptz)', 'backup_arm_worker()', 'backup_disarm_worker()', 'backup_post(text, integer)',
    'backup_stamp_legacy(uuid)', 'backup_start_run(text, uuid, boolean)', 'backup_cancel_run(uuid, text)', 'backup_inventory_step(uuid, integer)',
    'backup_dump_table_page(text, text, jsonb, integer, integer)', 'backup_schema_page(text, jsonb, integer)', 'backup_claim_work(text)',
    'backup_item_part(bigint, text, jsonb, jsonb, boolean)', 'backup_item_fail(bigint, text, text, boolean)', 'backup_item_done(bigint, text, bigint, text, text)',
    'backup_item_gone(bigint, text)', 'backup_release(text)', 'backup_manifest_page(uuid, bigint, integer)',
    'backup_finish_run(uuid, text, text, text, bigint, integer)', 'backup_fail_run(uuid, text, text)', 'backup_restore_manifest(uuid, boolean, jsonb)',
    'backup_restore_progress(bigint, text, jsonb)', 'backup_restore_result(bigint, text, boolean, jsonb, boolean)', 'backup_restore_finish(uuid)',
    'backup_monitor()', 'backup_alert_claim()', 'backup_alert_result(uuid, text)', 'backup_dispatch()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.backup_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_health() TO authenticated, service_role;