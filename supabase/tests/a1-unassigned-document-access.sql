-- Read-only synthetic authenticated identity; no accounts or memberships are changed.
DO $test$
DECLARE old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true);
BEGIN
 IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id='00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'Synthetic identity unexpectedly exists'; END IF;
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 IF alix_security.a1_document_super_admin() OR cardinality(alix_security.a1_document_tenants())<>0 THEN RAISE EXCEPTION 'A1 synthetic identity has privileges'; END IF;
 IF (SELECT count(*) FROM public.alixdocs_documents)<>0 THEN RAISE EXCEPTION 'A1 legacy documents disclosed'; END IF;
 IF (SELECT count(*) FROM public.alixdocs_versions)<>0 THEN RAISE EXCEPTION 'A1 file versions disclosed'; END IF;
 IF (SELECT count(*) FROM public.alixdocs2_documents)<>0 THEN RAISE EXCEPTION 'A1 documents disclosed'; END IF;
 IF (SELECT count(*) FROM public.alixdocs2_nc_servers)<>0 THEN RAISE EXCEPTION 'A1 cloud configuration disclosed'; END IF;
 IF (SELECT count(*) FROM storage.objects WHERE bucket_id='alixdocs-private')<>0 THEN RAISE EXCEPTION 'A1 private objects disclosed'; END IF;
 EXECUTE 'RESET ROLE';
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
END $test$;
