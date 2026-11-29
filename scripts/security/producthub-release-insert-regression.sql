-- Execute in a transaction; all attempted inserts must fail before any row exists.
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  BEGIN
    INSERT INTO public.ch_releases (product_id, version, content_hash, status, approved_by)
    VALUES ('00000000-0000-4000-8000-000000000000', 1, 'forged-proof', 'approved',
            '00000000-0000-4000-8000-000000000000');
    RAISE EXCEPTION 'Authenticated caller forged a release';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $test$;
RESET ROLE;
DO $test$
BEGIN
  IF has_table_privilege('anon','public.ch_releases','INSERT') THEN
    RAISE EXCEPTION 'Anonymous release creation allowed';
  END IF;
  IF NOT has_table_privilege('authenticated','public.ch_releases','SELECT') THEN
    RAISE EXCEPTION 'Release history reads removed';
  END IF;
  IF NOT has_table_privilege('service_role','public.ch_releases','INSERT') THEN
    RAISE EXCEPTION 'Existing server release path removed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.ch_releases'::regclass
                 AND tgname='ch_releases_worm' AND tgenabled='O') THEN
    RAISE EXCEPTION 'Release immutability lost';
  END IF;
END $test$;