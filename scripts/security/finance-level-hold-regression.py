"""Isolated acceptance (28.12.2026) of
 (1) the canonical reminder level across all reminder paths and channels,
 (2) the per-case review hold for statement notices without a bank line, and
 (3) the coverage gate of the global bank-data hold.
Synthetic rows in a disposable local database only; nothing is sent, booked or released anywhere."""
import os, pathlib, re, subprocess, uuid, json, concurrent.futures
here = pathlib.Path(__file__).resolve().parent
host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'): raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
db = 'flh_' + uuid.uuid4().hex
base = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'), '-U', 'nobody', '-v', 'ON_ERROR_STOP=1', '-At']
def q(sql, expected=None, database=None):
    r = subprocess.run(base + ['-d', database or db, '-c', sql], capture_output=True, text=True)
    if expected is None: assert r.returncode == 0, r.stderr
    else: assert r.returncode != 0 and expected in r.stderr, (expected, r.stderr, r.stdout)
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
checks = 0
def passed(n):
    global checks; checks += 1; print('PASS', n)
U = lambda: str(uuid.uuid4())
arr = lambda v: 'NULL' if v is None else "ARRAY[" + ",".join(f"'{x}'" for x in v) + "]::text[]"
A, B = U(), U()                      # two synthetic staff users
T1, T2 = U(), U()                    # two synthetic companies
SUF = ['']
def n():
    """New synthetic invoice number; also starts a new group of record ids so earlier cases never leak into later ones."""
    SUF[0] = '-' + U()[:6]; return ['SYN-' + U()[:8].upper()]

def claim(scope, record, level, channel, automatic, numbers=None, ids=None, actor=None):
    if scope != 'op_light_sms' and len(str(record)) < 30: record = str(record) + SUF[0]
    return json.loads(q(f"SELECT finance_dunning_claim('{scope}','{record}','{level}','{channel}',{str(automatic).lower()},{'NULL' if actor is None else repr(actor)+'::uuid'},{arr(ids)},{arr(numbers)})"))
def reason(r): return 'claimed' if r['claimed'] else r['reason']
def finish(c, status): return q(f"SELECT finance_dunning_finish('{c}','{status}')")
def age(c, interval): q(f"UPDATE audit_logs SET created_at=now()-interval '{interval}' WHERE id='{c}'")
def sent(scope, record, level, numbers, interval, automatic=True, channel='email', ids=None):
    c = claim(scope, record, level, channel, automatic, numbers, ids); assert c['claimed'], c
    finish(c['claim_id'], 'sent'); age(c['claim_id'], interval); return c['claim_id']
def claims(): return int(q("SELECT count(*) FROM audit_logs WHERE action='dunning_claim'"))
def invoice(number=None, tenant=T1, balance=100, table='zoho_invoices', status='sent', source='syn'):
    i = U(); number = number or n()[0]
    q(f"INSERT INTO {table}(id,invoice_number,total,balance,status,currency,source_system,tenant_id) VALUES('{i}','{number}',100,{balance},'{status}','EUR','{source}',{'NULL' if tenant is None else repr(tenant)})"); return i, number
def op(i, level=2, rcpt='synthetic@example.invalid', user=A):
    return json.loads(q(f"SET test.actor='{user}'; SET test.role='finance'; SELECT fibu_due_date_private.fibu_light_claim_dunning('{i}',{level}::smallint,'{rcpt}','Synthetic',NULL,NULL,NULL)"))
def oplog(i, number, level, interval, status='sent'):
    q(f"INSERT INTO op_light_dunning_log(invoice_id,invoice_number,recipient_email,level,send_status,sent_at,sent_by) VALUES('{i}','{number}','synthetic@example.invalid',{level},'{status}',now()-interval '{interval}','{A}')")
def hold(ids=None, nums=None): return q(f"SELECT bank_invoice_review_hold({arr(ids) if ids else 'ARRAY[]::text[]'},{arr(nums) if nums else 'ARRAY[]::text[]'})") == 't'
def note(number, tenant=T1, tx=None):
    r = U(); val = json.dumps({'rechnungsnummer': number, 'pruefstatus': 'offen'})
    q(f"INSERT INTO bank_audit_log(id,action,tenant_id,company_id,bank_transaction_id,new_value) VALUES('{r}','auszugszeile_pruefliste',{'NULL' if tenant is None else repr(tenant)},{'NULL' if tenant is None else repr(tenant)},{'NULL' if tx is None else repr(tx)},'{val}'::jsonb)"); return r
def notice_done(r, actor=A, expected=None, evidence='Kontoauszug 2026-08 Seite 3', text='Beleg geprüft, Zahlung eindeutig geklärt', checked='true'):
    out = q(f"SELECT bank_finish_review_notice('{r}','{actor}','{evidence}','{text}',{checked})", expected); return json.loads(out) if expected is None else None
def held(): return q("SELECT bank_financial_data_held()") == 't'
def cover(acc, frm, to, actor=A, expected=None, evidence='Kontoauszug vollständig abgeglichen, Saldo bestätigt'):
    out = q(f"SELECT bank_confirm_account_coverage('{acc}','{actor}',{frm},{to},'{evidence}','Lückenloser Abgleich je Buchungstag dokumentiert')", expected); return json.loads(out) if expected is None else None

q('CREATE DATABASE ' + db, database='postgres')
try:
    inv_cols = "id uuid PRIMARY KEY,invoice_number text,legal_invoice_number text,customer_name text,total numeric,balance numeric,status text,due_date date,currency text,source_system text,tenant_id uuid,handed_over_to text"
    q(f"""CREATE SCHEMA auth; CREATE SCHEMA fibu_due_date_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
    CREATE FUNCTION public.can_use_fibu_light() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.role',true)='finance' $$;
    CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
    CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,action text,module text,record_id text,details jsonb,created_at timestamptz DEFAULT now());
    CREATE FUNCTION public.log_audit_event(a text,m text,r text,d jsonb,b text,c text) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),a,m,r,d) $$;
    CREATE TABLE public.tenants(id uuid PRIMARY KEY,code text,legal_name text,is_active boolean DEFAULT true,zoho_source_system text);
    INSERT INTO tenants VALUES('{T1}','T1','Synthetic One',true,'syn'),('{T2}','T2','Synthetic Two',true,'syn2');
    CREATE FUNCTION public.tenant_id_for_source(_s text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.tenants WHERE zoho_source_system=_s $$;
    CREATE TABLE public.zoho_invoices({inv_cols}); CREATE TABLE public.zoho_recurring_invoices({inv_cols});
    CREATE TABLE public.bank_accounts(id uuid PRIMARY KEY,active boolean,automatic_booking_enabled boolean,tenant_id uuid,company_id text,iban text,currency text);
    CREATE TABLE public.bank_imports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_account_id uuid,tenant_id uuid,company_id text,status text,file_format text,file_name text,period_to date,imported_at timestamptz DEFAULT now());
    CREATE TABLE public.bank_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),raw_data jsonb DEFAULT '{{}}',bank_account_id uuid,tenant_id uuid,company_id text,currency text,booking_date date,amount numeric);
    CREATE TABLE public.bank_audit_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,company_id text,bank_transaction_id uuid,bank_import_id uuid,action text,old_value jsonb,new_value jsonb,user_id uuid,user_email text,created_at timestamptz DEFAULT now());
    CREATE TABLE public.bank_return_debits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid,invoice_id text,invoice_number text);
    CREATE TABLE public.bank_return_debit_allocations(id uuid DEFAULT gen_random_uuid(),return_debit_id uuid,invoice_id text,invoice_number text);
    CREATE TABLE public.bank_transaction_allocations(id uuid DEFAULT gen_random_uuid(),bank_transaction_id uuid,invoice_id text,invoice_number text);
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,email text,is_active boolean,account_status text,password_reset_required boolean);
    CREATE TABLE public.roles(id uuid PRIMARY KEY,name text); CREATE TABLE public.user_roles(user_id uuid,role_id uuid);
    CREATE TABLE public.user_tenant_access(user_id uuid,tenant_id uuid);
    CREATE TABLE public.op_light_case_events(id uuid DEFAULT gen_random_uuid(),invoice_id uuid,action text,pause_until date,created_at timestamptz DEFAULT now());
    CREATE TABLE public.op_light_installment_plans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid,total_amount numeric,status text DEFAULT 'active');
    CREATE TABLE public.op_light_installments(id uuid DEFAULT gen_random_uuid(),plan_id uuid,invoice_id uuid,amount numeric,due_date date,paid_at timestamptz);
    CREATE TABLE public.op_light_dunning_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid NOT NULL,invoice_number text,customer_name text,recipient_email text NOT NULL,level smallint NOT NULL,subject text,message text,template text,open_amount numeric,due_date date,send_status text NOT NULL DEFAULT 'sent',error_message text,sent_at timestamptz NOT NULL DEFAULT now(),sent_by uuid DEFAULT auth.uid(),created_at timestamptz NOT NULL DEFAULT now(),track_token uuid);
    CREATE TABLE public.collect_stage_config(code text);
    INSERT INTO collect_stage_config VALUES('pre_due'),('due'),('reminder_friendly'),('dunning_1'),('dunning_2'),('call_task'),('dunning_3'),('delivery_stop'),('decision');""")
    old = (here / 'finance-claim-balance-live-functions.sql').read_text()
    for name in ('fibu_due_date_private.fibu_light_finish_dunning', 'public.finance_dunning_finish', 'public.finance_dunning_invoice_tokens', 'public.finance_dunning_path'):
        q(re.search(r'(CREATE OR REPLACE FUNCTION ' + re.escape(name) + r'\(.*?\$function\$.*?\$function\$)', old, re.S).group(1))
    q((here / 'finance-level-hold-functions.sql').read_text())
    ra, rs = U(), U()
    q(f"""INSERT INTO roles VALUES('{ra}','Admin'),('{rs}','Super Admin');
    INSERT INTO user_profiles VALUES('{A}','a@example.invalid',true,'active',false),('{B}','b@example.invalid',true,'active',false);
    INSERT INTO user_roles VALUES('{A}','{rs}'),('{B}','{ra}'); INSERT INTO user_tenant_access VALUES('{B}','{T2}')""")

    # ============================================================ 1. Kanonische Mahnstufe
    lvl = lambda s, l: q(f"SELECT coalesce(finance_dunning_level('{s}','{l}'),'∅')")
    assert [lvl('finance_reminder', x) for x in '1234'] == ['reminder', 'dunning_1', 'dunning_2', 'dunning_3'] == [lvl('op_light_sms', x) for x in '1234'] == [lvl('collect_case', x) for x in ('reminder_friendly', 'dunning_1', 'dunning_2', 'dunning_3')]
    passed('Mahnwesen/OP Light 1–4 and collect reminder_friendly/dunning_1–3 resolve to the same four stages')
    assert lvl('finance_reminder', '1') != lvl('collect_case', 'dunning_1') and lvl('cmr_document', '2') == 'dunning_1' and lvl('op_light_sms_invoice', ' Zahlungserinnerung ') == 'reminder'; passed('level 1 is never dunning_1; CMR and the direct reminder SMS follow their own proven labels')
    assert [lvl(*x) for x in (('finance_reminder', '0'), ('finance_reminder', 'dunning_1'), ('collect_case', '2'), ('collect_case', 'unknown'), ('unknown_scope', '1'), ('cmr_document', '4'), ('return_debit', 'x'), ('rz_reminder', '1'))] == ['∅'] * 8
    passed('levels outside the proven configuration of their path are not resolvable')
    assert lvl('return_debit_mail', '1') == 'return_debit:1' and lvl('collect_case', 'pre_due') == 'collect:pre_due' and lvl('deposit_order', A).startswith('deposit:') and lvl('rz_reminder', 'erinnerung') == 'rz:erinnerung'
    passed('return debit, deposit, instalment reminder and non-dunning collect stages keep their own ladders')

    pairs = (('1', 'reminder_friendly'), ('2', 'dunning_1'), ('3', 'dunning_2'), ('4', 'dunning_3'))
    for num, code in pairs:
        N = n(); sent('finance_reminder', 'K:EUR', num, N, '3 days')
        assert [reason(claim('collect_case', 'F', code, ch, True, N)) for ch in ('sms', 'whatsapp', 'email')] == ['recent'] * 3, (num, code)
    passed('alias, 3 days old: automatic Mahnwesen level 1/2/3/4 blocks collect reminder_friendly/dunning_1/2/3 on every channel (4 pairs)')
    for num, code in pairs:
        N = n(); sent('collect_case', 'F', code, N, '3 days', channel='sms')
        assert reason(claim('finance_reminder', 'K:EUR', num, 'email', True, N)) == 'recent' and reason(claim('op_light_sms_invoice', 'x' + num, 'zahlungserinnerung', 'sms', True, N)) == ('recent' if num == '1' else 'claimed')
    passed('alias in the other direction: collect stage blocks the equal Mahnwesen level (4 pairs)')
    for num, code in pairs:
        i, N = invoice(); oplog(i, N, num, '3 days')
        assert reason(claim('collect_case', 'F', code, 'sms', True, [N])) == 'recent' and reason(claim('collect_case', 'F', code, 'sms', True, ids=[i])) == 'recent'
    passed('old OP Light log entry of level 1–4 blocks the equal collect stage, by number and by invoice id (4 pairs)')
    N = n(); sent('cmr_document', 'D', 2, N, '3 days'); assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', True, N)) == 'recent' and claim('collect_case', 'F', 'dunning_2', 'sms', True, N)['claimed']; passed('CMR 1. Mahnung equals dunning_1, the next stage stays possible')

    N = n(); sent('finance_reminder', 'K:EUR', 1, N, '3 days'); assert claim('collect_case', 'F', 'dunning_1', 'sms', True, N)['claimed']; passed('a real following stage after 3 days is allowed (level 1 then dunning_1)')
    N = n(); sent('finance_reminder', 'K:EUR', 2, N, '3 days'); assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', True, N)) == 'recent' and claim('collect_case', 'F', 'dunning_2', 'sms', True, N)['claimed']; passed('same stage refused, next stage allowed')
    N = n(); sent('finance_reminder', 'K:EUR', 2, N, '6 days 23 hours'); assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', True, N)) == 'recent'
    N = n(); sent('finance_reminder', 'K:EUR', 2, N, '7 days 1 hour'); assert claim('collect_case', 'F', 'dunning_1', 'sms', True, N)['claimed']; passed('inside 7 days refused, after 7 days allowed')
    N = n(); c = claim('finance_reminder', 'K:EUR', 2, 'email', False, N); assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', False, N)) in ('other_path', 'recent')
    finish(c['claim_id'], 'sent'); age(c['claim_id'], '23 hours'); assert reason(claim('finance_reminder', 'K:EUR', 2, 'sms', False, N)) == 'recent' and reason(claim('collect_case', 'F', 'dunning_1', 'sms', False, N)) == 'other_path'
    age(c['claim_id'], '25 hours'); assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', True, N)) == 'recent' and claim('collect_case', 'F', 'dunning_1', 'sms', False, N)['claimed']
    passed('manual reminders keep their 24-hour protection across aliases; the automatic run still waits 7 days')
    N = n(); c = claim('finance_reminder', 'K:EUR', 3, 'email', True, N); age(c['claim_id'], '3 days'); assert reason(claim('collect_case', 'F', 'dunning_2', 'whatsapp', True, N)) == 'recent'; passed('unclear send result keeps the stage reserved across paths')
    assert finish(c['claim_id'], 'failed') == 't' and claim('collect_case', 'F', 'dunning_2', 'whatsapp', True, N)['claimed']; passed('explicit refusal releases the stage across paths')

    before = claims(); N = n()
    assert [reason(claim(s, 'r', l, 'email', True, N)) for s, l in (('collect_case', '2'), ('finance_reminder', '0'), ('finance_reminder', 'dunning_1'), ('unknown_scope', '1'), ('cmr_document', '9'))] == ['level_unclear'] * 5 and claims() == before
    passed('unresolvable level: refused for clarification, nothing reserved')
    assert [reason(claim(s, 'r', l, 'email', True)) for s, l in (('finance_reminder', '2'), ('collect_case', 'dunning_1'), ('return_debit', '1'), ('cmr_document', '1'), ('op_light_sms_invoice', 'zahlungserinnerung'))] == ['claim_unclear'] * 5 and claims() == before
    passed('reminder without a resolvable receivable: refused for clarification')
    N = n(); q(f"""INSERT INTO audit_logs(action,module,record_id,details,created_at) VALUES('dunning_claim','finance','x',jsonb_build_object('scope','finance_reminder','record','K:EUR','level','Mahnstufe ?','channel','email','invoice_tokens',jsonb_build_array('{N[0]}')),now()-interval '3 days')""")
    assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', True, N)) == 'recent'; passed('an old entry whose level cannot be resolved blocks instead of allowing a second send')

    N = n(); sent('finance_reminder', 'K:EUR', 1, N, '3 days')
    assert claim('collect_case', 'F', 'pre_due', 'email', True, N)['claimed']; M = n(); sent('collect_case', 'F', 'pre_due', M, '2 days'); sent('collect_case', 'F', 'due', M, '25 hours')
    assert claim('finance_reminder', 'K:EUR', 1, 'email', True, M)['claimed']; passed('advance notice and due-date notice are not a reminder stage and do not consume one')
    d = U(); c = claim('deposit_order', 'O1', d, 'email', False); assert c['claimed'] and reason(claim('deposit_order', 'O1', d, 'sms', False)) == 'recent' and claim('deposit_order', 'O1', U(), 'sms', False)['claimed'] and claim('deposit_order', 'O2', d, 'sms', False)['claimed']
    passed('deposit reminders: one per order and stage across channels; other stage or order stays possible')
    # Sammel-Mail, SMS, Anzahlungsmahnung und Mahnlauf nennen dieselbe Anzahlung über ihren Auftrag und die aktuelle Stufe
    # (supabase/functions/_shared/deposit-claim.ts) – auch ohne jede Rechnungsnummer.
    n(); O, O2 = U(), U()
    m = claim('deposit_order', O, 'stage1', 'email', False); assert m['claimed']; finish(m['claim_id'], 'sent')
    assert reason(claim('deposit_order', O, 'stage1', 'sms', False)) == 'recent' and reason(claim('deposit_order', O, 'stage1', 'email', True)) == 'recent'
    passed('deposit without invoice number: collective mail blocks SMS (24 h) and the automatic run for the same stage')
    age(m['claim_id'], '3 days'); assert reason(claim('deposit_order', O, 'stage1', 'email', True)) == 'recent'; passed('deposit: automatic run three days after the collective mail stays blocked for that stage')
    assert claim('deposit_order', O2, 'stage1', 'email', True)['claimed'] and claim('deposit_order', O, 'stage2', 'email', True)['claimed']; passed('deposit: a separate deposit of another order and the real next stage stay possible')
    age(m['claim_id'], '7 days 1 hour'); assert claim('deposit_order', O, 'stage1', 'email', True)['claimed']; passed('deposit: the same stage is possible again after seven days')
    n(); O = U(); u = claim('deposit_order', O, 'stage1', 'email', False); assert u['claimed'] and reason(claim('deposit_order', O, 'stage1', 'email', True)) == 'recent'
    finish(u['claim_id'], 'failed'); assert claim('deposit_order', O, 'stage1', 'sms', False)['claimed']; passed('deposit: an unconfirmed send keeps the stage reserved, an explicit refusal frees it')
    n(); O = U()
    def one(k): return json.loads(q(f"SELECT finance_dunning_claim('deposit_order','{O}','stage1','{'email' if k % 2 else 'sms'}',{'true' if k % 3 == 0 else 'false'},NULL,NULL,NULL)"))['claimed']
    with concurrent.futures.ThreadPoolExecutor(12) as ex: won = sum(ex.map(one, range(18)))
    assert won == 1, won; passed('deposit: 18 simultaneous mail, SMS and run requests for one deposit and stage reserve exactly once')
    assert reason(claim('deposit_order', U(), 'x|y'.replace('|', ' '), 'email', False)) == 'level_unclear'; passed('deposit: a stage that cannot be resolved is not sent')
    X = n(); assert claim('return_debit_mail', 'R1', 1, 'email', False, X)['claimed'] and reason(claim('return_debit', 'R1', 1, 'email', True, X)) == 'recent'; passed('both return-debit senders share one ladder')
    assert claim('finance_reminder', 'K9:EUR', 2, 'email', True, n())['claimed'] and claim('collect_case', 'F9', 'dunning_1', 'sms', True, n())['claimed']; passed('other receivables are not blocked')

    # Offene Posten Light (E-Mail und SMS), bezahlt / Klärung / abgegeben / Ratenplan
    i, N = invoice(); sent('collect_case', 'F', 'dunning_1', [N], '3 days', channel='sms')
    assert op(i, level=2)['claimed']; passed('OP Light by hand after 3 days keeps the manual 24-hour rule')
    q("INSERT INTO app_settings VALUES('op_light_dunning_min_interval_hours','168')")
    i, N = invoice(); sent('collect_case', 'F', 'dunning_1', [N], '3 days', channel='sms')
    assert reason(op(i, level=2)) == 'recent' and op(i, level=3)['claimed']; passed('OP Light with a 7-day setting: collect dunning_1 blocks level 2, level 3 stays possible')
    q("DELETE FROM app_settings WHERE key='op_light_dunning_min_interval_hours'")
    i, N = invoice(); o = op(i, level=2, rcpt='+490000000000'); assert o['claimed']
    assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', True, [N])) == 'other_path'; s = claim('op_light_sms', o['claim_id'], 2, 'sms', False, ids=[i], actor=A); assert s['claimed']
    q(f"UPDATE op_light_dunning_log SET send_status='sent', sent_at=now()-interval '3 days' WHERE id='{o['claim_id']}'"); finish(s['claim_id'], 'sent'); age(s['claim_id'], '3 days')
    assert reason(claim('collect_case', 'F', 'dunning_1', 'sms', True, [N])) == 'recent' and reason(claim('finance_reminder', 'K:EUR', 2, 'email', True, [N])) == 'recent' and claim('finance_reminder', 'K:EUR', 3, 'email', True, [N])['claimed']
    passed('OP Light SMS of level 2: no second automatic send of the same stage through collect or Mahnwesen; next stage allowed')
    i, N = invoice(balance=0, status='paid'); assert reason(op(i)) == 'paid'
    i, N = invoice(); q(f"INSERT INTO op_light_case_events(invoice_id,action) VALUES('{i}','set')"); assert reason(op(i)) == 'case_active'
    i, N = invoice(); q(f"UPDATE zoho_invoices SET handed_over_to='x' WHERE id='{i}'"); assert reason(op(i)) == 'handed_over'
    i, N = invoice(); q(f"INSERT INTO op_light_installment_plans(invoice_id,total_amount) VALUES('{i}',100)"); assert reason(op(i)) == 'plan_active'
    passed('paid, disputed/held, handed-over invoices and kept instalment plans are never reminded')

    # Gleichzeitige Anfragen
    R = n(); jobs = [('finance_reminder', 'K7:EUR', 'email', 2), ('finance_reminder', 'K7:EUR', 'sms', 2), ('collect_case', 'F7', 'sms', 'dunning_1'), ('collect_case', 'F7', 'whatsapp', 'dunning_1'), ('cmr_document', 'D7', 'email', 2)] * 5
    with concurrent.futures.ThreadPoolExecutor(max_workers=25) as pool: res = list(pool.map(lambda j: claim(j[0], j[1], j[3], j[2], True, R)['claimed'], jobs))
    assert res.count(True) == 1 and int(q(f"SELECT count(*) FROM audit_logs WHERE action='dunning_claim' AND details->'invoice_tokens' ? '{R[0]}'")) == 1, res; passed('25 simultaneous alias requests over 3 paths and 3 channels: exactly one reservation')
    R = n(); sent('finance_reminder', 'K8:EUR', 2, R, '3 days'); jobs = [('collect_case', 'F8', 'sms', 'dunning_1'), ('collect_case', 'F8', 'whatsapp', 'dunning_1'), ('cmr_document', 'D8', 'email', 2), ('finance_reminder', 'K8:EUR', 'sms', 2)] * 5
    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool: res = list(pool.map(lambda j: claim(j[0], j[1], j[3], j[2], True, R)['claimed'], jobs))
    assert res.count(True) == 0, res; passed('20 simultaneous alias requests 3 days after the stage was sent: none reserved')
    i, N = invoice()
    def mixed(k): return op(i, rcpt='+490000000000' if k % 3 == 0 else 'synthetic@example.invalid')['claimed'] if k % 2 else claim('collect_case', 'F6', 'dunning_1', 'sms', True, ids=[i])['claimed']
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool: res = list(pool.map(mixed, range(16)))
    assert res.count(True) == 1, res; passed('16 simultaneous OP Light and collect requests for one invoice: exactly one reservation')

    # ============================================================ 2. Einzelfall-Sperre der Prüfliste
    i, N = invoice(balance=0, status='paid'); m, _ = invoice(number=N, balance=0, status='paid', table='zoho_recurring_invoices')
    assert not hold(nums=[N]) and not hold(ids=[i]); r = note(N)
    assert hold(nums=[N]) and hold(nums=[' ' + N.lower() + ' ']) and hold(ids=[i]) and hold(ids=[m]) and hold(ids=[i], nums=[N]); passed('open notice without a bank line holds its paid invoice by number, invoice id and mirrored invoice id')
    assert reason(claim('finance_reminder', 'K:EUR', 2, 'email', True, [N])) == 'review_hold' and reason(claim('collect_case', 'F', 'dunning_1', 'sms', False, ids=[i])) == 'review_hold' and reason(op(i)) in ('paid', 'review_hold')
    q(f"UPDATE zoho_invoices SET balance=50, status='sent' WHERE id='{i}'"); assert reason(op(i)) == 'review_hold' and reason(claim('op_light_sms_invoice', i, 'zahlungserinnerung', 'sms', False, ids=[i])) == 'review_hold'
    passed('held notice blocks every reminder path, also after the invoice is reopened')
    j, _ = invoice(number=N, tenant=T2); assert not hold(ids=[j]) and not hold(ids=[j], nums=[N]) and hold(nums=[N]) and hold(ids=[j, i]); passed('same number in another company is not held when the invoice is identified; number alone stays held')
    k, N2 = invoice(tenant=T2); note(N2, tenant=T1); assert not hold(nums=[N2]) and not hold(ids=[k]); passed('number that provably belongs only to another company is not held')
    k, N2b = invoice(tenant=None, source='syn2'); note(N2b, tenant=T1); assert not hold(ids=[k]); k, N2c = invoice(tenant=None, source='unknown'); note(N2c, tenant=T1); assert hold(ids=[k]) and hold(nums=[N2c]); passed('company resolved from the source system; an unresolvable company stays held')
    N3 = n()[0]; note(N3); assert hold(nums=[N3]); passed('notice whose invoice is not found yet stays held by number')
    note(''); q("INSERT INTO bank_audit_log(action,tenant_id,new_value) VALUES('auszugszeile_pruefliste','%s','{}'::jsonb)" % T1); o, NO = invoice(); assert not hold(ids=[o]) and not hold(nums=[NO]) and not hold(); passed('notice without an invoice number and unrelated invoices hold nothing')
    t = U(); q(f"INSERT INTO bank_transactions(id) VALUES('{t}')"); l, NL = invoice(); rl = note(NL, tx=t); assert hold(nums=[NL]) and hold(ids=[l]); passed('notice with a bank line holds its named invoice even without an allocation')
    notice_done(rl, expected='Bankzeile'); q(f"INSERT INTO bank_audit_log(action,bank_transaction_id) VALUES('einzelpruefung_abgeschlossen','{t}')"); assert not hold(nums=[NL]) and hold(nums=[N]); passed('closing the bank-line review releases exactly that case')
    mt = U(); q(f"INSERT INTO bank_transactions(id,raw_data) VALUES('{mt}','{{\"source\":\"manual_return_debit\"}}'::jsonb); INSERT INTO bank_return_debits(bank_transaction_id,invoice_number) VALUES('{mt}','SYN-OLD')"); assert hold(nums=['syn-old']); passed('manual return debits stay held as before')
    notice_done(r, actor=U(), expected='Kein aktives Konto'); notice_done(r, checked='false', expected='erforderlich'); notice_done(r, evidence='x', expected='erforderlich'); notice_done(r, actor=B, expected='Firma nicht zugänglich'); notice_done(U(), expected='Kein offener Prüfhinweis')
    q(f"DELETE FROM user_roles WHERE user_id='{B}'"); notice_done(r, actor=B, expected='Keine Berechtigung'); assert hold(nums=[N]); passed('release needs an active authorised person of that company, evidence, result and the later-payment check')
    q(f"INSERT INTO bank_audit_log(action,new_value) VALUES('einzelpruefung_abgeschlossen','{{\"review_id\":\"{U()}\"}}'::jsonb)"); assert hold(nums=[N]) and hold(ids=[i]); passed('closing another case never releases this one; it stays held when read again')
    d = notice_done(r); assert d['state'] == 'completed' and not hold(nums=[N]) and not hold(ids=[i]) and hold(nums=[N3]) and notice_done(r)['state'] == 'already_completed'
    assert q(f"SELECT user_id::text||'|'||(new_value->>'review_id')||'|'||(new_value->>'financial_actions') FROM bank_audit_log WHERE id='{d['id']}'") == f'{A}|{r}|false' and q(f"SELECT balance::text||status FROM zoho_invoices WHERE id='{i}'") == '50sent'
    passed('targeted release is logged once with person and evidence and changes no invoice, payment or bank line')

    # ============================================================ 3. Abdeckungsnachweis vor Ende der globalen Sperre
    acc = U(); q(f"INSERT INTO bank_accounts VALUES('{acc}',true,false,'{T1}','{T1}','DE00SYN','EUR'); UPDATE bank_transactions SET bank_account_id='{acc}',tenant_id='{T1}',company_id='{T1}',currency='EUR',booking_date=current_date-40,amount=1")
    def lines(frm, to, sign=1): q(f"INSERT INTO bank_transactions(bank_account_id,tenant_id,company_id,currency,booking_date,amount) SELECT '{acc}','{T1}','{T1}','EUR',d::date,{sign}*10 FROM generate_series(current_date-{frm},current_date-{to},interval '1 day') d")
    assert held(); imp = U(); q(f"INSERT INTO bank_imports(id,bank_account_id,tenant_id,company_id,status,file_format,file_name,period_to) VALUES('{imp}','{acc}','{T1}','{T1}','verarbeitet','csv','Synthetic_Export.csv',current_date)")
    assert held(); passed('a fresh export alone does not end the global hold')
    q(f"UPDATE bank_imports SET status='freigegeben_manuell' WHERE id='{imp}'"); assert held(); q(f"UPDATE bank_imports SET status='verarbeitet' WHERE id='{imp}'"); assert held(); passed('a mere status change does not end the global hold')
    F, Tt = "date_trunc('month',current_date-27)::date", 'current_date'
    lines(13, 0); lines(13, 0, -1); cover(acc, F, Tt, expected='mehr als fünf Tage'); passed('coverage with missing days (only the last 14 days present) cannot be confirmed')
    lines(70, 14)
    cover(acc, F, Tt, actor=B, expected='Nur Super Admin'); cover(acc, 'current_date-10', Tt, expected='Erste Bestätigung'); cover(acc, F, 'current_date+1', expected='Zeitraum ungültig'); cover(acc, F, Tt, evidence='kurz', expected='erforderlich'); cover(U(), F, Tt, expected='nicht gefunden')
    q(f"INSERT INTO app_settings VALUES('bank_accounts_not_released','{{\"accounts\":[{{\"id\":\"{acc}\"}}]}}')"); cover(acc, F, Tt, expected='ausgeschlossen'); q("DELETE FROM app_settings WHERE key='bank_accounts_not_released'")
    rv = U(); q(f"INSERT INTO bank_imports(id,bank_account_id,tenant_id,company_id,status,file_format,period_to) VALUES('{rv}','{acc}','{T1}','{T1}','pruefung_erforderlich','csv',current_date)"); cover(acc, F, Tt, expected='noch in Prüfung'); assert held()
    passed('confirmation is refused for other roles, short periods, future dates, missing evidence, excluded accounts and statements still in review')
    q(f"INSERT INTO bank_audit_log(action,tenant_id,new_value) VALUES('kontoabdeckung_bestaetigt','{T1}',jsonb_build_object('bank_account_id','{acc}','covered_from',(current_date-40)::text,'covered_to',current_date::text))"); assert held(); passed('a confirmation entry without a named person does not count')
    q(f"DELETE FROM bank_imports WHERE id='{rv}'"); q(f"DELETE FROM bank_transactions WHERE bank_account_id='{acc}' AND amount<0"); cover(acc, F, Tt, expected='Ein- oder Ausgänge'); lines(70, 0, -1); passed('a statement with incoming payments only cannot be confirmed')
    c = cover(acc, F, Tt); assert c['state'] == 'confirmed' and not held() and cover(acc, F, Tt)['state'] == 'already_confirmed'; passed('explicit documented confirmation of gapless coverage plus a current statement ends the hold for a verified account')
    q(f"INSERT INTO bank_imports(id,bank_account_id,tenant_id,company_id,status,file_format,period_to) VALUES('{rv}','{acc}','{T1}','{T1}','pruefung_erforderlich','csv',current_date)"); assert held(); q(f"DELETE FROM bank_imports WHERE id='{rv}'"); assert not held(); passed('a statement in review brings the hold back')
    q(f"UPDATE bank_audit_log SET new_value=new_value||jsonb_build_object('covered_to',(current_date-3)::text) WHERE id='{c['id']}'"); assert held(); passed('coverage that is no longer current brings the hold back')
    cover(acc, 'current_date-1', Tt, expected='Lücke zur letzten'); assert cover(acc, 'current_date-2', Tt)['state'] == 'confirmed' and not held(); passed('a following confirmation must join the previous one without a gap')
    acc2 = U(); q(f"INSERT INTO bank_accounts VALUES('{acc2}',true,false,'{T2}','{T2}','DE00SYN2','EUR')"); assert held(); passed('every released account needs its own confirmation; one account cannot release another')
    print(f'{checks} checks passed; nothing sent, nothing booked, nothing released')
finally:
    subprocess.run(base + ['-d', 'postgres', '-c', f'DROP DATABASE IF EXISTS {db} WITH (FORCE)'], capture_output=True)
