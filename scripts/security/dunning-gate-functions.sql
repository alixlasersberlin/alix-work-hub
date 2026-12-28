-- Einzelfall-Sperre aus der Bankprüfung und einheitliche Mahnreservierung für serverseitige Versandwege.
-- Additiv: keine neuen Tabellen, keine Datenänderung; Reservierungen sind unveränderliche audit_logs-Zeilen.

-- Rechnung gehört zu einer manuell erfassten Rücklastschrift oder zu einer Auszugszeile der Prüfliste,
-- deren Einzelprüfung noch nicht abgeschlossen ist (Abschluss = bank_audit_log 'einzelpruefung_abgeschlossen').
CREATE OR REPLACE FUNCTION public.bank_invoice_review_hold(p_invoice_ids text[], p_invoice_numbers text[])
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
 WITH ids AS (SELECT DISTINCT lower(btrim(x)) v FROM unnest(coalesce(p_invoice_ids, '{}'::text[])) x WHERE nullif(btrim(x),'') IS NOT NULL),
      nums AS (SELECT DISTINCT upper(btrim(x)) v FROM unnest(coalesce(p_invoice_numbers, '{}'::text[])) x WHERE nullif(btrim(x),'') IS NOT NULL)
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
                    AND (lower(a.invoice_id) IN (SELECT v FROM ids) OR upper(btrim(a.invoice_number)) IN (SELECT v FROM nums)))));
$function$;

-- Reservierung vor dem Versand: je Vorgang, Stufe und Kanal höchstens eine Mahnung im Mindestabstand.
-- Automatische Läufe: 7 Tage (app_settings.dunning_auto_min_interval_hours, Vorgabe 168);
-- manuelle Wiederholung: Schutz gegen Doppelversand (op_light_dunning_min_interval_hours, Vorgabe 24).
CREATE OR REPLACE FUNCTION public.finance_dunning_claim(p_scope text, p_record text, p_level text, p_channel text, p_automatic boolean,
    p_actor uuid DEFAULT NULL, p_invoice_ids text[] DEFAULT NULL, p_invoice_numbers text[] DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_key text; v_hours numeric; v_last timestamptz; v_id uuid;
BEGIN
  IF nullif(btrim(p_scope),'') IS NULL OR nullif(btrim(p_record),'') IS NULL OR nullif(btrim(p_level),'') IS NULL
     OR p_channel NOT IN ('email','sms','whatsapp','letter') OR p_automatic IS NULL
     OR position('|' in p_scope || p_record || p_level) > 0 THEN
    RAISE EXCEPTION 'Mahnreservierung unvollstaendig.';
  END IF;
  IF public.bank_invoice_review_hold(p_invoice_ids, p_invoice_numbers) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold');
  END IF;
  v_key := btrim(p_scope) || '|' || btrim(p_record) || '|' || btrim(p_level) || '|' || p_channel;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 4711));
  BEGIN
    SELECT nullif(value,'')::numeric INTO v_hours FROM public.app_settings
     WHERE key = CASE WHEN p_automatic THEN 'dunning_auto_min_interval_hours' ELSE 'op_light_dunning_min_interval_hours' END LIMIT 1;
  EXCEPTION WHEN others THEN v_hours := NULL;
  END;
  v_hours := greatest(coalesce(v_hours, CASE WHEN p_automatic THEN 168 ELSE 24 END), 1);
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance' AND a.record_id = v_key
     AND a.created_at > now() - make_interval(secs => v_hours * 3600)
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NOT NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours);
  END IF;
  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  VALUES (p_actor, 'dunning_claim', 'finance', v_key,
          jsonb_build_object('scope', btrim(p_scope), 'record', btrim(p_record), 'level', btrim(p_level), 'channel', p_channel,
                             'automatic', p_automatic, 'interval_hours', v_hours))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'dunning-' || v_id::text);
END;
$function$;

-- Abschluss genau einmal: 'sent' oder ausdrücklich 'failed'. Ohne Abschluss bleibt die Reservierung bestehen.
CREATE OR REPLACE FUNCTION public.finance_dunning_finish(p_claim_id uuid, p_status text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF p_status NOT IN ('sent','failed') THEN RAISE EXCEPTION 'Unzulaessiger Versandstatus.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_claim_id::text, 4712));
  IF NOT EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.id = p_claim_id AND a.action = 'dunning_claim' AND a.module = 'finance')
     OR EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance' AND r.record_id = p_claim_id::text)
  THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  VALUES (NULL, 'dunning_claim_result', 'finance', p_claim_id::text, jsonb_build_object('status', p_status));
  RETURN true;
END;
$function$;

-- GRANTS (live only; local test database has no API roles)
REVOKE ALL ON FUNCTION public.bank_invoice_review_hold(text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finance_dunning_claim(text, text, text, text, boolean, uuid, text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finance_dunning_finish(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bank_invoice_review_hold(text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.finance_dunning_claim(text, text, text, text, boolean, uuid, text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.finance_dunning_finish(uuid, text) TO service_role;
