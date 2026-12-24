DO $migration$
DECLARE snapshot_sql text; bulk_sql text;
BEGIN
 SELECT pg_get_functiondef('public.ph_market_release_snapshot()'::regprocedure) INTO snapshot_sql;
 IF position('master_status=''published'' AND commerce_online AND compliance_approved' IN snapshot_sql)=0 THEN RAISE EXCEPTION 'unexpected_snapshot_definition'; END IF;
 snapshot_sql:=replace(snapshot_sql,'master_status=''published'' AND commerce_online AND compliance_approved','master_status=''published'' AND commerce_online');
 EXECUTE snapshot_sql;
 SELECT pg_get_functiondef('alix_security.ph_market_bulk_de(jsonb,text,timestamptz,timestamptz,boolean,boolean,timestamptz,timestamptz,text)'::regprocedure) INTO bulk_sql;
 IF position('IF (gates->>''compliance_approved'')::boolean IS NOT TRUE THEN hint:=CASE WHEN (gates->>''compliance_present'')::boolean THEN ''compliance_not_approved'' ELSE ''compliance_missing'' END; END IF;' IN bulk_sql)=0 THEN RAISE EXCEPTION 'unexpected_bulk_definition'; END IF;
 bulk_sql:=replace(bulk_sql,'-- Missing compliance no longer refuses the save (owner decision 2026-12-24); the export gate stays closed and is reported.','-- Owner decision 2026-12-24: compliance does not gate export. Other gates and evidence remain required.');
 bulk_sql:=replace(bulk_sql,'IF (gates->>''compliance_approved'')::boolean IS NOT TRUE THEN hint:=CASE WHEN (gates->>''compliance_present'')::boolean THEN ''compliance_not_approved'' ELSE ''compliance_missing'' END; END IF;','');
 EXECUTE bulk_sql;
END $migration$;