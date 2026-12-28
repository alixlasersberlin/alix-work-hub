CREATE OR REPLACE FUNCTION public.finance_dunning_level(p_scope text, p_level text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  -- Kanonische Mahnstufe je Mahnweg, nur nach nachgewiesener Konfiguration:
  --   Mahnwesen / Offene Posten Light (Mahnwesen.tsx, OffenePostenLight.tsx): 1 Zahlungserinnerung, 2 = 1. Mahnung, 3 = 2. Mahnung, 4 = Letzte Mahnung
  --   Inkasso (collect_stage_config): reminder_friendly, dunning_1, dunning_2, dunning_3; übrige Stufen bleiben eigene Stufen
  --   CMR (cmr-dunning-run levelConfig): 1 Zahlungserinnerung, 2 = 1. Mahnung, 3 = 2. Mahnung
  --   Rücklastschrift, Anzahlung, Ratenzahlungs-Erinnerung: eigene Stufenleitern, nie mit anderen gleichgesetzt
  -- NULL = nicht sicher auflösbar; der Aufrufer versendet dann nicht.
  SELECT CASE
    WHEN x.s IN ('finance_reminder', 'op_light', 'op_light_sms') THEN
      CASE x.l WHEN '1' THEN 'reminder' WHEN '2' THEN 'dunning_1' WHEN '3' THEN 'dunning_2' WHEN '4' THEN 'dunning_3' END
    WHEN x.s = 'cmr_document' THEN
      CASE x.l WHEN '1' THEN 'reminder' WHEN '2' THEN 'dunning_1' WHEN '3' THEN 'dunning_2' END
    WHEN x.s = 'collect_case' THEN
      CASE WHEN x.l = 'reminder_friendly' THEN 'reminder'
           WHEN x.l IN ('dunning_1', 'dunning_2', 'dunning_3') THEN x.l
           WHEN x.l = 'kontakt' OR EXISTS (SELECT 1 FROM public.collect_stage_config c WHERE lower(btrim(c.code)) = x.l) THEN 'collect:' || x.l END
    WHEN x.s = 'op_light_sms_invoice' THEN CASE WHEN x.l = 'zahlungserinnerung' THEN 'reminder' END
    WHEN x.s IN ('op_light_sms_deposit', 'op_light_sms_device_lock') THEN CASE WHEN x.l = 'zahlungserinnerung' THEN x.s || ':' || x.l END
    WHEN x.s = 'return_debit' THEN CASE WHEN x.l ~ '^[1-9]$' OR x.l = 'manuell' THEN 'return_debit:' || x.l END
    WHEN x.s = 'deposit_order' THEN CASE WHEN x.l ~ '^[a-z0-9_-]{1,64}$' THEN 'deposit:' || x.l END
    WHEN x.s = 'rz_reminder' THEN CASE WHEN x.l = 'erinnerung' THEN 'rz:erinnerung' END
  END
  FROM (SELECT public.finance_dunning_path(p_scope) AS s, lower(btrim(coalesce(p_level, ''))) AS l) x;
$function$;
CREATE OR REPLACE FUNCTION public.finance_dunning_claim(p_scope text, p_record text, p_level text, p_channel text, p_automatic boolean, p_actor uuid DEFAULT NULL::uuid, p_invoice_ids text[] DEFAULT NULL::text[], p_invoice_numbers text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_key text; v_hours numeric; v_last timestamptz; v_id uuid; v_tokens text[]; v_tok text;
        v_path text; v_level text; v_canon text; v_record text; v_ids text[] := p_invoice_ids; v_skip uuid; v_log public.op_light_dunning_log%ROWTYPE;
BEGIN
  IF nullif(btrim(p_scope),'') IS NULL OR nullif(btrim(p_record),'') IS NULL OR nullif(btrim(p_level),'') IS NULL
     OR p_channel NOT IN ('email','sms','whatsapp','letter') OR p_automatic IS NULL
     OR position('|' in p_scope || p_record || p_level) > 0 THEN
    RAISE EXCEPTION 'Mahnreservierung unvollstaendig.';
  END IF;
  v_path := public.finance_dunning_path(p_scope); v_level := lower(btrim(p_level)); v_record := btrim(p_record);
  -- Kanonische Mahnstufe: jede Stufe wird über die nachgewiesene Konfiguration ihres Mahnwegs aufgelöst.
  -- Nicht auflösbar = kein Versand (Klärung), niemals ein bloßer Textvergleich.
  v_canon := public.finance_dunning_level(p_scope, p_level);
  IF v_canon IS NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'level_unclear'); END IF;

  -- SMS aus „Offene Posten Light“: gilt nur zusammen mit der dort gerade angelegten, noch offenen Reservierung.
  IF v_path = 'op_light_sms' THEN
    BEGIN v_skip := v_record::uuid; EXCEPTION WHEN others THEN RETURN jsonb_build_object('claimed', false, 'reason', 'no_reservation'); END;
    SELECT * INTO v_log FROM public.op_light_dunning_log WHERE id = v_skip FOR UPDATE;
    IF NOT FOUND OR v_log.send_status <> 'claimed' OR position('@' in coalesce(v_log.recipient_email,'')) > 0
       OR v_log.sent_at < now() - interval '15 minutes' OR v_log.level::text <> v_level
       OR (p_actor IS NOT NULL AND v_log.sent_by IS DISTINCT FROM p_actor)
       OR NOT (lower(v_log.invoice_id::text) = ANY (SELECT lower(btrim(x)) FROM unnest(coalesce(p_invoice_ids,'{}'::text[])) x)) THEN
      RETURN jsonb_build_object('claimed', false, 'reason', 'no_reservation');
    END IF;
    v_ids := ARRAY[v_log.invoice_id::text];
  END IF;

  IF public.bank_invoice_review_hold(v_ids, p_invoice_numbers) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold');
  END IF;
  v_tokens := public.finance_dunning_invoice_tokens(v_ids, p_invoice_numbers);
  -- Mahnwege, die immer eine Rechnung betreffen, brauchen eine auflösbare Forderung; sonst wäre die wegübergreifende Sperre blind.
  IF cardinality(v_tokens) = 0 AND v_path IN ('finance_reminder','collect_case','return_debit','cmr_document','op_light_sms','op_light_sms_invoice') THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'claim_unclear');
  END IF;
  FOREACH v_tok IN ARRAY v_tokens LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_tok, 4713));
  END LOOP;
  -- Eine Sperre je Forderung, unabhängig vom Kanal: gleichzeitige Anfragen laufen nacheinander.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_path || '|' || v_record, 4711));

  -- Wegübergreifende Sperre: dieselbe Rechnung höchstens über einen Mahnweg je 24 Stunden.
  IF cardinality(v_tokens) > 0 THEN
    SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
     WHERE a.action = 'dunning_claim' AND a.module = 'finance'
       AND a.created_at > now() - interval '24 hours'
       AND public.finance_dunning_path(a.details->>'scope') IS DISTINCT FROM v_path
       AND a.details->'invoice_tokens' ?| v_tokens
       AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                        AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
    IF v_last IS NULL AND v_path <> 'op_light_sms' THEN
      SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
       WHERE l.send_status IN ('sent','claimed') AND l.sent_at > now() - interval '24 hours'
         AND l.id IS DISTINCT FROM v_skip
         AND ('id:' || lower(l.invoice_id::text) = ANY (v_tokens) OR upper(btrim(l.invoice_number)) = ANY (v_tokens));
    END IF;
    IF v_last IS NOT NULL THEN
      RETURN jsonb_build_object('claimed', false, 'reason', 'other_path', 'last_at', v_last, 'interval_hours', 24);
    END IF;
  END IF;

  BEGIN
    SELECT nullif(value,'')::numeric INTO v_hours FROM public.app_settings
     WHERE key = CASE WHEN p_automatic THEN 'dunning_auto_min_interval_hours' ELSE 'op_light_dunning_min_interval_hours' END LIMIT 1;
  EXCEPTION WHEN others THEN v_hours := NULL;
  END;
  v_hours := greatest(coalesce(v_hours, CASE WHEN p_automatic THEN 168 ELSE 24 END), 1);

  -- Dieselbe Mahnstufe derselben Forderung: kein zweiter Versand im Mindestabstand – gleich über welchen Kanal oder Weg.
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance'
     AND a.created_at > now() - make_interval(secs => v_hours * 3600)
     AND coalesce(public.finance_dunning_level(a.details->>'scope', a.details->>'level'), v_canon) = v_canon
     AND ((public.finance_dunning_path(a.details->>'scope') = v_path AND btrim(a.details->>'record') = v_record)
          OR (cardinality(v_tokens) > 0 AND a.details->'invoice_tokens' ?| v_tokens))
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NULL AND cardinality(v_tokens) > 0 THEN
    SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
     WHERE l.send_status IN ('sent','claimed') AND l.sent_at > now() - make_interval(secs => v_hours * 3600)
       AND l.id IS DISTINCT FROM v_skip AND coalesce(public.finance_dunning_level('op_light', l.level::text), v_canon) = v_canon
       AND ('id:' || lower(l.invoice_id::text) = ANY (v_tokens) OR upper(btrim(l.invoice_number)) = ANY (v_tokens));
  END IF;
  IF v_last IS NOT NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours);
  END IF;

  v_key := btrim(p_scope) || '|' || v_record || '|' || btrim(p_level) || '|' || p_channel;
  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  VALUES (p_actor, 'dunning_claim', 'finance', v_key,
          jsonb_build_object('scope', btrim(p_scope), 'record', v_record, 'level', btrim(p_level), 'canonical_level', v_canon, 'channel', p_channel,
                             'automatic', p_automatic, 'interval_hours', v_hours, 'invoice_tokens', to_jsonb(v_tokens)))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'dunning-' || v_id::text);
END;
$function$;
CREATE OR REPLACE FUNCTION fibu_due_date_private.fibu_light_claim_dunning(p_invoice_id uuid, p_level smallint, p_recipient text, p_subject text, p_message text DEFAULT NULL::text, p_open_amount numeric DEFAULT NULL::numeric, p_track_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_inv public.zoho_invoices%ROWTYPE; v_id uuid; v_hours numeric; v_last timestamptz; v_case record;
        v_tokens text[]; v_tok text;
BEGIN
  IF NOT public.can_use_fibu_light() THEN RAISE EXCEPTION 'Keine Berechtigung fuer FIBU LIGHT.'; END IF;
  IF p_level IS NULL OR p_level < 1 OR p_level > 4 OR nullif(btrim(p_recipient),'') IS NULL THEN RAISE EXCEPTION 'Mahnstufe oder Empfaenger fehlt.'; END IF;
  SELECT * INTO v_inv FROM public.zoho_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rechnung nicht gefunden.'; END IF;
  IF lower(coalesce(v_inv.status,'')) IN ('draft','entwurf','void','storniert','cancelled') THEN RETURN jsonb_build_object('claimed', false, 'reason', 'invalid'); END IF;
  IF coalesce(v_inv.balance,0) <= 0.009 THEN RETURN jsonb_build_object('claimed', false, 'reason', 'paid'); END IF;
  IF v_inv.handed_over_to IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'handed_over'); END IF;
  SELECT ce.action, ce.pause_until INTO v_case FROM public.op_light_case_events ce WHERE ce.invoice_id = p_invoice_id ORDER BY ce.created_at DESC LIMIT 1;
  IF FOUND AND v_case.action = 'set' AND (v_case.pause_until IS NULL OR v_case.pause_until >= current_date) THEN RETURN jsonb_build_object('claimed', false, 'reason', 'case_active'); END IF;
  IF public.bank_invoice_review_hold(ARRAY[p_invoice_id::text], ARRAY[v_inv.invoice_number, v_inv.legal_invoice_number]) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold'); END IF;
  IF EXISTS (SELECT 1 FROM public.op_light_installment_plans pl WHERE pl.invoice_id = p_invoice_id AND pl.status = 'active'
              AND coalesce((SELECT sum(it.amount) FROM public.op_light_installments it WHERE it.plan_id = pl.id AND it.due_date < current_date), 0)
                  <= coalesce(pl.total_amount, 0) - coalesce(v_inv.balance, 0) + 0.01)
  THEN RETURN jsonb_build_object('claimed', false, 'reason', 'plan_active'); END IF;
  v_tokens := public.finance_dunning_invoice_tokens(ARRAY[p_invoice_id::text], ARRAY[v_inv.invoice_number, v_inv.legal_invoice_number]);
  FOREACH v_tok IN ARRAY v_tokens LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_tok, 4713));
  END LOOP;
  -- Anderer Mahnweg in den letzten 24 Stunden (die eigene SMS-Bindung zählt über das eigene Protokoll).
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance'
     AND a.created_at > now() - interval '24 hours'
     AND public.finance_dunning_path(a.details->>'scope') IS DISTINCT FROM 'op_light_sms'
     AND a.details->'invoice_tokens' ?| v_tokens
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'other_path', 'last_at', v_last, 'interval_hours', 24); END IF;
  v_last := NULL;
  BEGIN
    SELECT nullif(value,'')::numeric INTO v_hours FROM public.app_settings WHERE key = 'op_light_dunning_min_interval_hours' LIMIT 1;
  EXCEPTION WHEN others THEN v_hours := NULL;
  END;
  v_hours := greatest(coalesce(v_hours, 24), 1);
  -- Dieselbe kanonische Mahnstufe über einen anderen Mahnweg (z. B. Stufe 2 hier = dunning_1 im Inkasso): kein zweiter Versand im Mindestabstand.
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance'
     AND a.created_at > now() - make_interval(secs => v_hours * 3600)
     AND public.finance_dunning_path(a.details->>'scope') IS DISTINCT FROM 'op_light_sms'
     AND a.details->'invoice_tokens' ?| v_tokens
     AND coalesce(public.finance_dunning_level(a.details->>'scope', a.details->>'level'), public.finance_dunning_level('op_light', p_level::text))
         = public.finance_dunning_level('op_light', p_level::text)
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours); END IF;
  v_last := NULL;
  -- Dieselbe Stufe: weder per E-Mail noch per SMS ein zweites Mal im Mindestabstand.
  SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
   WHERE l.invoice_id = p_invoice_id AND l.level = p_level AND l.send_status IN ('sent','claimed')
     AND l.sent_at > now() - make_interval(secs => v_hours * 3600);
  IF v_last IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours); END IF;
  INSERT INTO public.op_light_dunning_log (invoice_id, invoice_number, customer_name, recipient_email, level, subject, message, template, open_amount, due_date, send_status, track_token)
  VALUES (p_invoice_id, coalesce(v_inv.legal_invoice_number, v_inv.invoice_number), v_inv.customer_name, btrim(p_recipient), p_level, p_subject, p_message, 'finance-reminder',
          coalesce(p_open_amount, v_inv.balance), v_inv.due_date, 'claimed', p_track_token)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'op-light-dunning-' || v_id::text);
END;
$function$;
CREATE OR REPLACE FUNCTION public.bank_invoice_review_hold(p_invoice_ids text[], p_invoice_numbers text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 WITH ids AS (SELECT DISTINCT lower(btrim(x)) v FROM unnest(coalesce(p_invoice_ids, '{}'::text[])) x WHERE nullif(btrim(x),'') IS NOT NULL),
      nums AS (SELECT DISTINCT upper(btrim(x)) v FROM unnest(coalesce(p_invoice_numbers, '{}'::text[])) x WHERE nullif(btrim(x),'') IS NOT NULL),
      uid AS (SELECT CASE WHEN v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v::uuid END u FROM ids),
      -- Offene Zeilen der Prüfliste mit konkreter Rechnungsnummer – mit oder ohne verknüpfte Bankzeile.
      notes AS (
        SELECT l.tenant_id, btrim(l.new_value->>'rechnungsnummer') raw, upper(btrim(l.new_value->>'rechnungsnummer')) num FROM public.bank_audit_log l
         WHERE l.action = 'auszugszeile_pruefliste' AND nullif(btrim(l.new_value->>'rechnungsnummer'),'') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.bank_audit_log d WHERE d.action = 'einzelpruefung_abgeschlossen'
                            AND ((l.bank_transaction_id IS NOT NULL AND d.bank_transaction_id = l.bank_transaction_id)
                                 OR d.new_value->>'review_id' = l.id::text))),
      -- Nur die in Frage kommenden Rechnungen (einmalig und wiederkehrend), mit sicher aufgelöster Firma.
      cand AS (
        SELECT z.id, z.invoice_number, z.legal_invoice_number, coalesce(z.tenant_id, public.tenant_id_for_source(z.source_system)) tenant
          FROM public.zoho_invoices z WHERE z.id IN (SELECT u FROM uid WHERE u IS NOT NULL)
        UNION SELECT z.id, z.invoice_number, z.legal_invoice_number, coalesce(z.tenant_id, public.tenant_id_for_source(z.source_system))
          FROM public.zoho_invoices z WHERE z.invoice_number IN (SELECT raw FROM notes UNION SELECT num FROM notes)
        UNION SELECT z.id, z.invoice_number, z.legal_invoice_number, coalesce(z.tenant_id, public.tenant_id_for_source(z.source_system))
          FROM public.zoho_invoices z WHERE z.legal_invoice_number IN (SELECT raw FROM notes UNION SELECT num FROM notes)
        UNION SELECT z.id, z.invoice_number, z.legal_invoice_number, coalesce(z.tenant_id, public.tenant_id_for_source(z.source_system))
          FROM public.zoho_recurring_invoices z WHERE z.id IN (SELECT u FROM uid WHERE u IS NOT NULL)
        UNION SELECT z.id, z.invoice_number, z.legal_invoice_number, coalesce(z.tenant_id, public.tenant_id_for_source(z.source_system))
          FROM public.zoho_recurring_invoices z WHERE z.invoice_number IN (SELECT raw FROM notes UNION SELECT num FROM notes)
        UNION SELECT z.id, z.invoice_number, z.legal_invoice_number, coalesce(z.tenant_id, public.tenant_id_for_source(z.source_system))
          FROM public.zoho_recurring_invoices z WHERE z.legal_invoice_number IN (SELECT raw FROM notes UNION SELECT num FROM notes)),
      allinv AS (SELECT c.id, upper(btrim(n)) num, c.tenant FROM cand c CROSS JOIN LATERAL unnest(ARRAY[c.invoice_number, c.legal_invoice_number]) n
                  WHERE nullif(btrim(n),'') IS NOT NULL)
 SELECT EXISTS (
   SELECT 1 FROM public.bank_transactions t
    WHERE (t.raw_data->>'source' = 'manual_return_debit'
           OR EXISTS (SELECT 1 FROM public.bank_audit_log l WHERE l.bank_transaction_id = t.id AND l.action = 'auszugszeile_pruefliste'))
      AND NOT EXISTS (SELECT 1 FROM public.bank_audit_log l WHERE l.bank_transaction_id = t.id AND l.action = 'einzelpruefung_abgeschlossen')
      AND (EXISTS (SELECT 1 FROM public.bank_return_debits r WHERE r.bank_transaction_id = t.id
                    AND (lower(r.invoice_id) IN (SELECT v FROM ids) OR upper(btrim(r.invoice_number)) IN (SELECT v FROM nums)))
        OR EXISTS (SELECT 1 FROM public.bank_return_debits r JOIN public.bank_return_debit_allocations a ON a.return_debit_id = r.id
                    WHERE r.bank_transaction_id = t.id
                      AND (lower(a.invoice_id) IN (SELECT v FROM ids) OR upper(btrim(a.invoice_number)) IN (SELECT v FROM nums)))
        OR EXISTS (SELECT 1 FROM public.bank_transaction_allocations a WHERE a.bank_transaction_id = t.id
                    AND (lower(a.invoice_id) IN (SELECT v FROM ids) OR upper(btrim(a.invoice_number)) IN (SELECT v FROM nums)))))
 OR EXISTS (
   SELECT 1 FROM notes o
    WHERE
      -- per Rechnungs-ID: die Rechnung trägt diese Nummer und gehört zur Firma der Prüfzeile (unbekannte Firma sperrt)
      EXISTS (SELECT 1 FROM allinv i WHERE i.id IN (SELECT u FROM uid) AND i.num = o.num
               AND (o.tenant_id IS NULL OR i.tenant IS NULL OR i.tenant = o.tenant_id))
      -- per Rechnungsnummer: gesperrt, außer die Nummer gehört nachweislich nur zu Rechnungen anderer Firmen
      OR (o.num IN (SELECT v FROM nums)
          AND CASE WHEN EXISTS (SELECT 1 FROM allinv i WHERE i.id IN (SELECT u FROM uid) AND i.num = o.num)
                   THEN EXISTS (SELECT 1 FROM allinv i WHERE i.id IN (SELECT u FROM uid) AND i.num = o.num
                                 AND (o.tenant_id IS NULL OR i.tenant IS NULL OR i.tenant = o.tenant_id))
                   WHEN EXISTS (SELECT 1 FROM allinv i WHERE i.num = o.num)
                   THEN EXISTS (SELECT 1 FROM allinv i WHERE i.num = o.num AND (o.tenant_id IS NULL OR i.tenant IS NULL OR i.tenant = o.tenant_id))
                   ELSE true END));
$function$;
CREATE OR REPLACE FUNCTION public.bank_finish_review_notice(p_review uuid, p_actor uuid, p_evidence text, p_note text, p_later_payments_checked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_row public.bank_audit_log%rowtype; v_super boolean; v_id uuid; v_email text;
BEGIN
  IF p_actor IS NULL OR p_review IS NULL OR p_later_payments_checked IS DISTINCT FROM true OR length(btrim(coalesce(p_evidence,''))) < 5
     OR length(btrim(coalesce(p_note,''))) < 10 OR length(p_evidence) > 1000 OR length(p_note) > 3000 THEN
    RAISE EXCEPTION 'Belegnachweis, Prüfergebnis und Nachzahlungsprüfung erforderlich';
  END IF;
  SELECT email INTO v_email FROM public.user_profiles WHERE id = p_actor AND is_active AND account_status = 'active' AND NOT coalesce(password_reset_required, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'Kein aktives Konto'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.user_roles u JOIN public.roles r ON r.id = u.role_id WHERE u.user_id = p_actor AND r.name = 'Super Admin') INTO v_super;
  IF NOT v_super AND NOT EXISTS (SELECT 1 FROM public.user_roles u JOIN public.roles r ON r.id = u.role_id WHERE u.user_id = p_actor AND r.name = 'Admin') THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_review::text, 774411));
  SELECT * INTO v_row FROM public.bank_audit_log WHERE id = p_review AND action = 'auszugszeile_pruefliste';
  IF NOT FOUND THEN RAISE EXCEPTION 'Kein offener Prüfhinweis'; END IF;
  -- Mit verknüpfter Bankzeile gilt der Abschluss über die Bankzeile; hier nur Hinweise ohne Bankzeile.
  IF v_row.bank_transaction_id IS NOT NULL THEN RAISE EXCEPTION 'Dieser Hinweis hat eine Bankzeile; bitte dort abschließen'; END IF;
  IF v_row.tenant_id IS NOT NULL AND NOT v_super AND NOT EXISTS (
       SELECT 1 FROM public.user_tenant_access a JOIN public.tenants t ON t.id = a.tenant_id
        WHERE a.user_id = p_actor AND a.tenant_id = v_row.tenant_id AND t.is_active) THEN
    RAISE EXCEPTION 'Firma nicht zugänglich';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_audit_log d WHERE d.action = 'einzelpruefung_abgeschlossen' AND d.new_value->>'review_id' = p_review::text) THEN
    RETURN jsonb_build_object('state', 'already_completed');
  END IF;
  INSERT INTO public.bank_audit_log (action, bank_transaction_id, tenant_id, company_id, user_id, user_email, new_value)
  VALUES ('einzelpruefung_abgeschlossen', NULL, v_row.tenant_id, v_row.company_id, p_actor, v_email,
          jsonb_build_object('review_id', p_review::text, 'rechnungsnummer', v_row.new_value->>'rechnungsnummer', 'evidence', btrim(p_evidence), 'note', btrim(p_note),
                             'later_payments_checked', true, 'pruefstatus', 'abgeschlossen', 'financial_actions', false))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('state', 'completed', 'id', v_id);
END;
$function$;
CREATE OR REPLACE FUNCTION public.bank_confirm_account_coverage(p_account uuid, p_actor uuid, p_from date, p_to date, p_evidence text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_acc public.bank_accounts%rowtype; v_email text; v_prev date; v_id uuid;
BEGIN
  IF p_actor IS NULL OR p_account IS NULL OR p_from IS NULL OR p_to IS NULL THEN RAISE EXCEPTION 'Angaben unvollständig'; END IF;
  IF length(btrim(coalesce(p_evidence,''))) < 10 OR length(p_evidence) > 1000 OR length(btrim(coalesce(p_note,''))) < 10 OR length(p_note) > 3000 THEN
    RAISE EXCEPTION 'Beleg des vollständigen Abgleichs und Begründung erforderlich';
  END IF;
  SELECT email INTO v_email FROM public.user_profiles WHERE id = p_actor AND is_active AND account_status = 'active' AND NOT coalesce(password_reset_required, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'Kein aktives Konto'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles u JOIN public.roles r ON r.id = u.role_id WHERE u.user_id = p_actor AND r.name = 'Super Admin') THEN
    RAISE EXCEPTION 'Nur Super Admin';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_account::text, 774412));
  SELECT * INTO v_acc FROM public.bank_accounts WHERE id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bankkonto nicht gefunden'; END IF;
  IF NOT coalesce(v_acc.active, false) OR v_acc.tenant_id IS NULL OR nullif(btrim(v_acc.company_id), '') IS NULL OR nullif(btrim(v_acc.iban), '') IS NULL THEN
    RAISE EXCEPTION 'Bankkonto ist keiner Gesellschaft verifiziert zugeordnet';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_settings s CROSS JOIN LATERAL jsonb_array_elements(s.value::jsonb->'accounts') e
              WHERE s.key = 'bank_accounts_not_released' AND e->>'id' = p_account::text) THEN
    RAISE EXCEPTION 'Bankkonto ist von der Automatik ausgeschlossen';
  END IF;
  IF p_to > current_date OR p_from > p_to THEN RAISE EXCEPTION 'Zeitraum ungültig'; END IF;
  IF EXISTS (SELECT 1 FROM public.bank_imports i WHERE i.bank_account_id = p_account AND i.status = 'pruefung_erforderlich') THEN
    RAISE EXCEPTION 'Ein Kontoauszug dieses Kontos ist noch in Prüfung';
  END IF;
  SELECT max((c.new_value->>'covered_to')::date) INTO v_prev FROM public.bank_audit_log c
   WHERE c.action = 'kontoabdeckung_bestaetigt' AND c.user_id IS NOT NULL AND c.tenant_id = v_acc.tenant_id AND c.new_value->>'bank_account_id' = p_account::text
     AND c.new_value->>'covered_to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  IF v_prev IS NOT NULL THEN
    IF p_to <= v_prev THEN RETURN jsonb_build_object('state', 'already_confirmed', 'covered_to', v_prev); END IF;
    IF p_from > v_prev + 1 THEN RAISE EXCEPTION 'Lücke zur letzten bestätigten Abdeckung (bis %)', v_prev; END IF;
  ELSIF p_from > date_trunc('month', p_to)::date OR p_to - p_from < 27 THEN
    RAISE EXCEPTION 'Erste Bestätigung braucht mindestens den laufenden Monat ab dem Ersten und vier Wochen';
  END IF;
  -- Belegte Abdeckung: im bestätigten Zeitraum darf es keine Strecke von mehr als fünf Tagen ohne Bankzeile geben,
  -- und es müssen Ein- und Ausgänge vorliegen. Ein einzelner neuer Export ohne die Tage davor genügt nie.
  IF EXISTS (
    WITH d AS (SELECT DISTINCT x.booking_date b FROM public.bank_transactions x
                WHERE x.bank_account_id = p_account AND x.booking_date BETWEEN greatest(p_from, coalesce(v_prev + 1, p_from)) AND p_to
               UNION SELECT greatest(p_from, coalesce(v_prev + 1, p_from)) - 1 UNION SELECT p_to + 1),
         g AS (SELECT b, lead(b) OVER (ORDER BY b) nb FROM d)
    SELECT 1 FROM g WHERE nb - b > 6) THEN
    RAISE EXCEPTION 'Im Zeitraum fehlen Bankzeilen für mehr als fünf Tage am Stück';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bank_transactions x WHERE x.bank_account_id = p_account AND x.booking_date BETWEEN p_from AND p_to AND x.amount > 0)
     OR NOT EXISTS (SELECT 1 FROM public.bank_transactions x WHERE x.bank_account_id = p_account AND x.booking_date BETWEEN p_from AND p_to AND x.amount < 0) THEN
    RAISE EXCEPTION 'Im Zeitraum fehlen Ein- oder Ausgänge';
  END IF;
  INSERT INTO public.bank_audit_log (action, tenant_id, company_id, user_id, user_email, new_value)
  VALUES ('kontoabdeckung_bestaetigt', v_acc.tenant_id, v_acc.company_id, p_actor, v_email,
          jsonb_build_object('bank_account_id', p_account::text, 'covered_from', p_from::text, 'covered_to', p_to::text,
                             'evidence', btrim(p_evidence), 'note', btrim(p_note), 'financial_actions', false))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('state', 'confirmed', 'id', v_id);
END;
$function$;
CREATE OR REPLACE FUNCTION public.bank_financial_data_held()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT NOT EXISTS (SELECT 1 FROM public.bank_accounts WHERE active)
 OR EXISTS (SELECT 1 FROM public.bank_accounts a LEFT JOIN public.tenants t ON t.id=a.tenant_id
   WHERE a.active
     -- An account the owner explicitly keeps but does not release (app_settings.bank_accounts_not_released) is not
     -- part of the automation: it must have automatic booking off and no lines at all.
     AND NOT (NOT coalesce(a.automatic_booking_enabled,false)
          AND NOT EXISTS(SELECT 1 FROM public.bank_transactions x WHERE x.bank_account_id=a.id)
          AND EXISTS(SELECT 1 FROM public.app_settings s
          CROSS JOIN LATERAL jsonb_array_elements(s.value::jsonb->'accounts') e
          WHERE s.key='bank_accounts_not_released' AND e->>'id'=a.id::text))
     AND (a.tenant_id IS NULL OR nullif(btrim(a.company_id),'') IS NULL
     OR nullif(btrim(a.iban),'') IS NULL OR nullif(btrim(t.legal_name),'') IS NULL
     OR NOT coalesce(t.is_active,false)
     OR NOT EXISTS(SELECT 1 FROM public.bank_imports i WHERE i.bank_account_id=a.id
       AND i.tenant_id=a.tenant_id AND i.company_id=a.company_id AND i.status='verarbeitet'
       AND lower(coalesce(i.file_format,'')) IN ('csv','mt940','camt053')
       AND coalesce(i.file_name,'') !~* '((^|[^a-z])nur([^a-z]|$)|gefiltert|filter|teil|abgleich|abstimm)'
       AND i.period_to BETWEEN current_date-2 AND current_date AND i.imported_at <= now())
     -- A fresh export or a status change alone never lifts the hold: every released account additionally needs an
     -- explicit, documented confirmation of a complete reconciliation (bank_confirm_account_coverage, Super Admin)
     -- whose gapless coverage reaches the present, and no statement of the account may still be in review.
     OR EXISTS(SELECT 1 FROM public.bank_imports i WHERE i.bank_account_id=a.id AND i.status='pruefung_erforderlich')
     OR NOT EXISTS(SELECT 1 FROM public.bank_audit_log c WHERE c.action='kontoabdeckung_bestaetigt'
       AND c.user_id IS NOT NULL AND c.tenant_id=a.tenant_id AND c.new_value->>'bank_account_id'=a.id::text
       AND c.new_value->>'covered_from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       AND CASE WHEN c.new_value->>'covered_to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                THEN (c.new_value->>'covered_to')::date BETWEEN current_date-2 AND current_date ELSE false END)))
 OR EXISTS(SELECT 1 FROM public.bank_transactions x LEFT JOIN public.bank_accounts b ON b.id=x.bank_account_id WHERE b.id IS NULL OR x.tenant_id IS NULL OR x.company_id IS NULL OR x.tenant_id IS DISTINCT FROM b.tenant_id OR x.company_id IS DISTINCT FROM b.company_id OR upper(x.currency) IS DISTINCT FROM upper(b.currency));
$function$;

REVOKE ALL ON FUNCTION public.finance_dunning_level(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_dunning_level(text, text) TO service_role;
REVOKE ALL ON FUNCTION public.bank_finish_review_notice(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bank_finish_review_notice(uuid, uuid, text, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.bank_confirm_account_coverage(uuid, uuid, date, date, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bank_confirm_account_coverage(uuid, uuid, date, date, text, text) TO service_role;
DROP POLICY IF EXISTS bank_coverage_record_insert ON public.bank_audit_log;
DROP POLICY IF EXISTS bank_coverage_record_update ON public.bank_audit_log;
DROP POLICY IF EXISTS bank_coverage_record_delete ON public.bank_audit_log;
CREATE POLICY bank_coverage_record_insert ON public.bank_audit_log AS RESTRICTIVE FOR INSERT WITH CHECK (action <> 'kontoabdeckung_bestaetigt');
CREATE POLICY bank_coverage_record_update ON public.bank_audit_log AS RESTRICTIVE FOR UPDATE USING (action <> 'kontoabdeckung_bestaetigt') WITH CHECK (action <> 'kontoabdeckung_bestaetigt');
CREATE POLICY bank_coverage_record_delete ON public.bank_audit_log AS RESTRICTIVE FOR DELETE USING (action <> 'kontoabdeckung_bestaetigt');