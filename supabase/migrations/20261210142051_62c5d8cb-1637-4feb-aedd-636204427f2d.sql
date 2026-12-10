DO $mig$
DECLARE
  v_bad text;
  v_n int;
  v_auftrag text := 'Einmaliges Nachtragen der Kundenverknüpfung (Altlast Sammelimport 07.08.2026), Freigabe Alix Lasers International vom 10.12.2026';
  v_durch text := 'Lovable-Assistent im Auftrag von Alix Lasers International';
BEGIN
  CREATE TEMP TABLE _m(nr text PRIMARY KEY, link text NOT NULL, cust uuid NOT NULL) ON COMMIT DROP;
  INSERT INTO _m(nr, link, cust) VALUES
('INV-6433','598077000001545061','8739921d-35e3-4be7-9d9f-2455e1d0c2b5'),('INV-6434','598077000001545061','8739921d-35e3-4be7-9d9f-2455e1d0c2b5'),('RE-AS-2026-001001','ab7173bf-6c4c-4c21-93e2-a313f5d7fd6c','ab7173bf-6c4c-4c21-93e2-a313f5d7fd6c'),('RE-2026-04369','8739921d-35e3-4be7-9d9f-2455e1d0c2b5','8739921d-35e3-4be7-9d9f-2455e1d0c2b5'),
('RE-2026-04631','598077000000096115','9dec1c26-edbd-4410-a099-a4cedfeeaa07'),
('INV-3605','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),('INV-3948','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),('INV-4322','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),('INV-4682','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),('INV-5036','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),('INV-5404','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),('INV-5759','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),('INV-6116','598077000000096211','c0b34471-6bf5-4771-9c59-5cabfd3d4112'),
('INV-5294','598077000000105971','edf6bf03-466a-45eb-8e91-4059c419f967'),('INV-5658','598077000000105971','edf6bf03-466a-45eb-8e91-4059c419f967'),('INV-6021','598077000000105971','edf6bf03-466a-45eb-8e91-4059c419f967'),('INV-6377','598077000000105971','edf6bf03-466a-45eb-8e91-4059c419f967'),('INV-6729','598077000000105971','edf6bf03-466a-45eb-8e91-4059c419f967'),('INV-7123','598077000000105971','edf6bf03-466a-45eb-8e91-4059c419f967'),('INV-7502','598077000000105971','edf6bf03-466a-45eb-8e91-4059c419f967'),
('RE-AS-2026-001009','21b0430e-63e5-411c-ba65-599a3504ec04','21b0430e-63e5-411c-ba65-599a3504ec04'),('INV-3730','598077000000097619','b0d4c860-5754-4af9-b14b-78a98fac1d18'),
('INV-8882','598077000000100067','7793e87d-73ab-4496-87c9-5cd7f6596d6c'),('INV-9293','598077000000100067','7793e87d-73ab-4496-87c9-5cd7f6596d6c'),('INV-9692','598077000000100067','7793e87d-73ab-4496-87c9-5cd7f6596d6c'),('INV-10103','598077000000100067','7793e87d-73ab-4496-87c9-5cd7f6596d6c'),
('INV-7158','598077000001929075','2e4396ce-4897-42f9-abd3-dc2eab13ca5b'),('INV-7537','598077000001929075','2e4396ce-4897-42f9-abd3-dc2eab13ca5b'),('INV-7920','598077000001929075','2e4396ce-4897-42f9-abd3-dc2eab13ca5b'),('INV-8531','598077000001929075','2e4396ce-4897-42f9-abd3-dc2eab13ca5b'),('INV-9204','598077000001929075','2e4396ce-4897-42f9-abd3-dc2eab13ca5b'),
('RE-2026-04519','K-2026-04519','2ad3fdd0-c353-45f2-b176-70e9313ddde5'),('INV-10090','598077000007200292','67e884e6-fea4-413a-bffa-2a4301013ab1'),('INV-9468','598077000002147047','99955615-4de7-4183-847d-c5e4b682206e'),
('INV-6587','598077000000109011','cf84db71-8be4-4c69-970e-8864020ab002'),('INV-7706','598077000000109011','cf84db71-8be4-4c69-970e-8864020ab002'),('INV-8308','598077000000109011','cf84db71-8be4-4c69-970e-8864020ab002'),('INV-8990','598077000000109011','cf84db71-8be4-4c69-970e-8864020ab002'),('INV-9399','598077000000109011','cf84db71-8be4-4c69-970e-8864020ab002'),('INV-9798','598077000000109011','cf84db71-8be4-4c69-970e-8864020ab002'),('INV-10208','598077000000109011','cf84db71-8be4-4c69-970e-8864020ab002'),
('INV-9071','598077000001894074','20fd0837-3fd9-423b-bcff-f699de189585'),('RE-REP-2026081101','598077000000101123','88f08abc-9d98-439c-aaea-b41d37c41b17'),('GEB-2026-0073','K-2026-04318','e00f6e0a-0c32-4c9a-a616-24d42d893fd5'),('RE-2026-04309','598077000000098691','aae9623f-953c-45da-818f-05070da74182'),('INV-8414','598077000005440015','a3b10e41-1f0f-469c-9fd9-012c1e3c528e'),('INV-9909','598077000007444040','c4d5c1d5-276d-4f86-bced-fd9f42bcd6fd'),('INV-8389','598077000005347271','542dc809-8d13-4584-ad41-a64f40ddab8d'),
('GEB-2026-0050','0c93b0a4-cb1a-4cab-b111-cc7a8f6dc8a2','0c93b0a4-cb1a-4cab-b111-cc7a8f6dc8a2'),
('RE-2026-04338','5d6f15b8-3b1c-4333-a19e-dcbb46970b66','5d6f15b8-3b1c-4333-a19e-dcbb46970b66'),('INV-3546','598077000000105347','4bc90442-d17f-4846-91ca-d9406fcaf2e4'),('INV-4256','598077000000105347','4bc90442-d17f-4846-91ca-d9406fcaf2e4'),('RE-2026-04317','598077000000877291','b355d617-c593-4734-96c3-3ecbcfddc498'),
('INV-3885','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-4234','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-4618','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-4964','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-5329','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-5689','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-6047','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-6401','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-6753','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-7147','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-7525','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-7901','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-8512','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),('INV-9185','598077000000108739','9cbeff97-151a-496e-8380-45a3769b81d7'),
('INV-5989','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),('INV-6348','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),('INV-6703','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),('INV-7096','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),('INV-7476','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),('INV-7859','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),('INV-8473','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),('INV-9147','598077000000098947','8f9c3897-19e7-4cf1-b008-f2970c2750f1'),
('RE-AS-2026-001011','440bd50a-d118-46c7-bd0e-ca8c8417918f','440bd50a-d118-46c7-bd0e-ca8c8417918f'),('INV-9666','598077000000555359','b1d39527-c6a2-4fc0-8cb5-fdaf299af6bb'),('GEB-2026-0002','598077000005103003','1a4b38e8-9896-448c-b348-3ad4db50f107'),('RE-REP-2026082601','598077000000107235','103afcef-af99-4c1a-87d8-741f6f6205f1'),('RE-2026-04349','68d207df-3fcc-4522-acb5-e845af6d5c7d','68d207df-3fcc-4522-acb5-e845af6d5c7d'),
('INV-10263','598077000001812044','efb3c627-a980-466c-aca4-93d0e630879e'),('INV-10245','598077000001812044','efb3c627-a980-466c-aca4-93d0e630879e'),('INV-7589','598077000000341301','eb3f9095-f83f-4126-9fec-8f2a66c35ce4'),('INV-9254','598077000000341301','eb3f9095-f83f-4126-9fec-8f2a66c35ce4'),
('INV-4249','598077000000110803','9e835f67-e2fc-4414-835d-8b6a2f76984d'),('INV-4250','598077000000110803','9e835f67-e2fc-4414-835d-8b6a2f76984d'),('INV-4244','598077000000110803','9e835f67-e2fc-4414-835d-8b6a2f76984d'),
('INV-5059','598077000000105651','7da7e128-251d-43ed-9a73-5b6f93a66178'),('INV-5198','598077000000105651','7da7e128-251d-43ed-9a73-5b6f93a66178'),('INV-5427','598077000000105651','7da7e128-251d-43ed-9a73-5b6f93a66178'),('INV-5782','598077000000105651','7da7e128-251d-43ed-9a73-5b6f93a66178'),('INV-6139','598077000000105651','7da7e128-251d-43ed-9a73-5b6f93a66178');

  SELECT count(*) INTO v_n FROM _m;
  IF v_n <> 92 THEN RAISE EXCEPTION 'Erwartet 92 Zuordnungen, gefunden %', v_n; END IF;

  CREATE TEMP TABLE _t ON COMMIT DROP AS
    SELECT 'zoho_invoices'::text AS tbl, i.id, i.invoice_number, i.legal_invoice_number, i.tenant_id, i.customer_name,
           i.total, i.invoice_date, i.currency, m.link, m.cust
      FROM public.zoho_invoices i JOIN _m m ON m.nr = i.invoice_number
     WHERE i.customer_id IS NULL OR i.customer_id = ''
    UNION ALL
    SELECT 'zoho_recurring_invoices', r.id, r.invoice_number, r.legal_invoice_number, r.tenant_id, r.customer_name,
           r.total, r.invoice_date, r.currency, m.link, m.cust
      FROM public.zoho_recurring_invoices r JOIN _m m ON m.nr = r.invoice_number
     WHERE r.customer_id IS NULL OR r.customer_id = '';

  -- Wiederholter Lauf: bereits nachgetragen, nichts zu tun
  IF NOT EXISTS (SELECT 1 FROM _t) THEN RETURN; END IF;

  SELECT string_agg(m.nr, ', ') INTO v_bad FROM _m m WHERE NOT EXISTS (SELECT 1 FROM _t t WHERE t.invoice_number = m.nr);
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Rechnung ohne Kunde nicht gefunden: %', v_bad; END IF;

  SELECT string_agg(x.invoice_number, ', ') INTO v_bad
    FROM (SELECT invoice_number FROM _t GROUP BY 1 HAVING count(DISTINCT coalesce(customer_name,'')) > 1 OR count(*) > 2) x;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Rechnungsnummer nicht eindeutig: %', v_bad; END IF;

  SELECT string_agg(m.nr, ', ') INTO v_bad FROM _m m
   WHERE NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = m.cust AND m.link IN (c.id::text, c.external_customer_id));
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Kunde passt nicht zur Verknüpfung: %', v_bad; END IF;

  SELECT string_agg(DISTINCT m.link, ', ') INTO v_bad FROM _m m
   WHERE (SELECT count(*) FROM public.customers c WHERE c.external_customer_id = m.link OR c.id::text = m.link) <> 1;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Kundenkennung nicht eindeutig: %', v_bad; END IF;

  -- Schutz nur für diesen einen Vorgang aussetzen (Tabelle bleibt bis zum Abschluss für andere Schreibzugriffe gesperrt)
  ALTER TABLE public.zoho_invoices DISABLE TRIGGER trg_gobd_invoice_guard;
  UPDATE public.zoho_invoices i SET customer_id = t.link
    FROM _t t WHERE t.tbl = 'zoho_invoices' AND i.id = t.id AND (i.customer_id IS NULL OR i.customer_id = '');
  ALTER TABLE public.zoho_invoices ENABLE TRIGGER trg_gobd_invoice_guard;

  UPDATE public.zoho_recurring_invoices r SET customer_id = t.link
    FROM _t t WHERE t.tbl = 'zoho_recurring_invoices' AND r.id = t.id AND (r.customer_id IS NULL OR r.customer_id = '');

  -- Schutz wieder aktiv?
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.zoho_invoices'::regclass
                   AND tgname = 'trg_gobd_invoice_guard' AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'Rechnungsschutz ist nicht wieder aktiv';
  END IF;

  -- Inhalt unverändert?
  SELECT string_agg(t.invoice_number, ', ') INTO v_bad FROM _t t
    JOIN public.zoho_invoices i ON t.tbl = 'zoho_invoices' AND i.id = t.id
   WHERE i.total IS DISTINCT FROM t.total OR i.invoice_date IS DISTINCT FROM t.invoice_date
      OR i.invoice_number IS DISTINCT FROM t.invoice_number OR i.legal_invoice_number IS DISTINCT FROM t.legal_invoice_number
      OR i.currency IS DISTINCT FROM t.currency OR i.customer_name IS DISTINCT FROM t.customer_name
      OR i.customer_id IS DISTINCT FROM t.link;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Unerwartete Änderung an Rechnung: %', v_bad; END IF;

  INSERT INTO public.invoice_audit_log(invoice_id, invoice_number, tenant_id, user_id, action, reason, fields, metadata)
  SELECT t.id, coalesce(t.legal_invoice_number, t.invoice_number), t.tenant_id, NULL, 'CUSTOMER_LINK_BACKFILL', v_auftrag,
         ARRAY['customer_id'],
         jsonb_build_object('vorher', NULL, 'nachher', t.link, 'kunde_id', t.cust,
           'kunde_name', (SELECT coalesce(nullif(c.company_name,''), c.contact_name) FROM public.customers c WHERE c.id = t.cust),
           'rechnungsname', t.customer_name, 'rechnungsnummer', t.invoice_number,
           'zeitpunkt', now(), 'ausgefuehrt_durch', v_durch)
    FROM _t t WHERE t.tbl = 'zoho_invoices';

  INSERT INTO public.audit_logs(user_id, action, module, record_id, details)
  SELECT NULL, 'rechnung_kunde_nachgetragen', t.tbl, t.id::text,
         jsonb_build_object('auftrag', v_auftrag, 'rechnungsnummer', t.invoice_number, 'rechnungsname', t.customer_name,
           'vorher', jsonb_build_object('customer_id', NULL),
           'nachher', jsonb_build_object('customer_id', t.link, 'kunde_id', t.cust,
             'kunde_name', (SELECT coalesce(nullif(c.company_name,''), c.contact_name) FROM public.customers c WHERE c.id = t.cust)),
           'zeitpunkt', now(), 'ausgefuehrt_durch', v_durch,
           'unveraendert', 'Inhalt, Betrag, Datum, Rechnungsnummer')
    FROM _t t;
END
$mig$;