-- Hetzner-Sicherung, Nachtrag: (1) Der Verlauf älterer Sicherungen (backups_metadata) wird nie umgeschrieben; die
-- Zuordnung steht allein in backup_runs.legacy_backup_ids. (2) Im Bucket "backups" werden nur die datierten
-- Sicherungsordner (JJJJ-MM-TT/…) ausgelassen; alle übrigen dort abgelegten Originale werden mitgesichert.

CREATE OR REPLACE FUNCTION public.backup_stamp_legacy(p_run uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- Absichtlich ohne Wirkung: andere Prüfungen lesen storage_location und message des Verlaufs unverändert.
  RETURN;
END $$;

CREATE OR REPLACE FUNCTION public.backup_inventory_step(p_run uuid, p_limit integer DEFAULT 2000) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.backup_runs; cfg jsonb := public.backup_queue_config(); v_schemas text[]; v_excl text[];
        v_phase text; v_bucket text; v_name text; v_upper text; v_cnt integer; v_last text; v_first text; v_seg text; v_probe integer := 0;
        v_lim integer := LEAST(GREATEST(COALESCE(p_limit, 2000), 1), 10000);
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
    UPDATE public.backup_runs SET cursor = CASE WHEN v_bucket IS NULL THEN jsonb_build_object('phase', 'backups', 'name', '')
                                               ELSE jsonb_build_object('phase', 'objects', 'bucket', v_bucket, 'name', '') END,
           last_progress_at = now(), updated_at = now() WHERE id = p_run;
    RETURN false;
  END IF;

  v_name := COALESCE(r.cursor->>'name', '');
  IF v_phase = 'objects' THEN
    v_bucket := r.cursor->>'bucket';
    v_upper := NULL;
  ELSE
    -- Bucket "backups": datierte Sicherungsordner überspringen (je Ordner ein Indexzugriff), den Rest inventarisieren.
    v_bucket := 'backups';
    LOOP
      SELECT o.name INTO v_first FROM storage.objects o
       WHERE o.bucket_id = 'backups' AND o.name COLLATE "C" > v_name COLLATE "C" AND o.archived_at IS NULL AND NOT COALESCE(o.is_delete_marker, false)
       ORDER BY o.name COLLATE "C" LIMIT 1;
      IF v_first IS NULL THEN v_bucket := NULL; EXIT; END IF;
      v_seg := split_part(v_first, '/', 1);
      IF v_first ~ '^\d{4}-\d{2}-\d{2}/' THEN
        v_name := v_seg || '0';
        v_probe := v_probe + 1;
        IF v_probe >= 400 THEN
          UPDATE public.backup_runs SET cursor = jsonb_build_object('phase', 'backups', 'name', v_name), last_progress_at = now(), updated_at = now() WHERE id = p_run;
          RETURN false;
        END IF;
        CONTINUE;
      END IF;
      v_upper := CASE WHEN position('/' in v_first) > 0 THEN v_seg || '0' ELSE v_first || chr(1) END;
      EXIT;
    END LOOP;
  END IF;

  IF v_bucket IS NOT NULL THEN
    WITH page AS (
      SELECT o.name, public.backup_object_version(o.version, o.metadata, o.updated_at) AS tag,
             NULLIF(o.metadata->>'size', '')::bigint AS size
        FROM storage.objects o
       WHERE o.bucket_id = v_bucket AND o.name COLLATE "C" > v_name COLLATE "C"
         AND (v_upper IS NULL OR o.name COLLATE "C" < v_upper COLLATE "C")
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
    IF v_phase = 'backups' THEN
      -- volle Seite: im selben Ordner weiter; sonst hinter dem Ordner fortsetzen
      UPDATE public.backup_runs SET cursor = jsonb_build_object('phase', 'backups', 'name', CASE WHEN v_cnt >= v_lim THEN v_last ELSE v_upper END),
             last_progress_at = now(), updated_at = now() WHERE id = p_run;
      RETURN false;
    END IF;
    IF v_cnt >= v_lim THEN
      UPDATE public.backup_runs SET cursor = jsonb_build_object('phase', 'objects', 'bucket', v_bucket, 'name', v_last), last_progress_at = now(), updated_at = now() WHERE id = p_run;
      RETURN false;
    END IF;
    SELECT id INTO v_first FROM storage.buckets WHERE id > v_bucket AND id <> ALL (v_excl) ORDER BY id LIMIT 1;
    UPDATE public.backup_runs SET cursor = CASE WHEN v_first IS NULL THEN jsonb_build_object('phase', 'backups', 'name', '')
                                               ELSE jsonb_build_object('phase', 'objects', 'bucket', v_first, 'name', '') END,
           last_progress_at = now(), updated_at = now() WHERE id = p_run;
    RETURN false;
  END IF;

  UPDATE public.backup_runs
     SET status = 'copying', inventory_done_at = now(), cursor = '{}'::jsonb, last_progress_at = now(), updated_at = now(),
         items_total = (SELECT count(*) FROM public.backup_run_items WHERE run_id = p_run),
         bytes_total = COALESCE((SELECT sum(expected_size) FROM public.backup_run_items WHERE run_id = p_run AND kind = 'object'), 0)
   WHERE id = p_run;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.backup_inventory_step(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backup_inventory_step(uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public.backup_stamp_legacy(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backup_stamp_legacy(uuid) TO service_role;