-- Synthetic, temporary version rows only; no production records or accounts are changed.
CREATE TEMP TABLE a1_version_scope_probe(document_id uuid,version_number integer,storage_bucket text,storage_path text);
CREATE TRIGGER a1_probe BEFORE INSERT ON a1_version_scope_probe FOR EACH ROW EXECUTE FUNCTION public.a1_validate_document_version();
DO $test$
DECLARE d uuid:='11111111-1111-4111-8111-111111111111'; path text; rejected boolean;
BEGIN
 INSERT INTO a1_version_scope_probe VALUES(d,2,'alixdocs-private','docs/'||d::text||'/v2/synthetic.pdf');
 FOR path IN SELECT unnest(ARRAY['docs/22222222-2222-4222-8222-222222222222/v2/synthetic.pdf','docs/'||d::text||'/v1/synthetic.pdf','docs/'||d::text||'/v2/..','docs/'||d::text||'/v2/%2e%2e','docs/'||d::text||'/v2/a/b','docs/'||d::text||'/v2/']) LOOP
  rejected:=false;
  BEGIN INSERT INTO a1_version_scope_probe VALUES(d,2,'alixdocs-private',path); EXCEPTION WHEN insufficient_privilege THEN rejected:=true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'A1 invalid path was accepted'; END IF;
 END LOOP;
 rejected:=false;
 BEGIN INSERT INTO a1_version_scope_probe VALUES(d,2,'other-bucket','docs/'||d::text||'/v2/synthetic.pdf'); EXCEPTION WHEN insufficient_privilege THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'A1 foreign bucket was accepted'; END IF;
END $test$;
DROP TABLE a1_version_scope_probe;
