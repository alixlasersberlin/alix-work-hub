REVOKE INSERT ON public.ch_releases FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS ch_releases_insert ON public.ch_releases;
COMMENT ON TABLE public.ch_releases IS 'Revisionssichere serverseitige Freigabe-Snapshots; keine direkten Browser-INSERTs mit frei wählbaren Freigabefeldern.';
DO $verify$
BEGIN
 IF has_table_privilege('authenticated','public.ch_releases','INSERT') OR has_table_privilege('anon','public.ch_releases','INSERT') THEN RAISE EXCEPTION 'Direct release insertion remains exposed'; END IF;
 IF NOT has_table_privilege('authenticated','public.ch_releases','SELECT') OR NOT has_table_privilege('service_role','public.ch_releases','INSERT') THEN RAISE EXCEPTION 'Existing read or server release access lost'; END IF;
END $verify$;