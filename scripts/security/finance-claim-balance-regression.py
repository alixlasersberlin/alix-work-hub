"""Isolated acceptance of (1) the return-debit balance rule and (2) the central reminder claim.
Runs the live function definitions against synthetic rows in a disposable local database; nothing is sent or booked anywhere."""
import os, pathlib, subprocess, uuid, json, concurrent.futures
here = pathlib.Path(__file__).resolve().parent
host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'): raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
db = 'fcb_' + uuid.uuid4().hex
base = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'), '-U', 'nobody', '-v', 'ON_ERROR_STOP=1', '-At']
def q(sql, database=None):
    r = subprocess.run(base + ['-d', database or db, '-c', sql], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
checks = 0
def passed(n):
    global checks; checks += 1; print('PASS', n)
U = lambda: str(uuid.uuid4())
A, B = U(), U()

# ---------------------------------------------------------------- balance helpers
def invoice(total, balance, table='zoho_invoices', ext=None):
    i = U(); q(f"INSERT INTO {table}(id,invoice_number,total,balance,status,currency,source_system,zoho_invoice_id,due_date) VALUES('{i}','SYN-{i[:8]}',{total},{balance},'sent','EUR','syn',{'NULL' if ext is None else repr(ext)},current_date-30)"); return i
def bal(i, table='zoho_invoices'): return float(q(f"SELECT balance FROM {table} WHERE id='{i}'"))
def marks(i): return q(f"SELECT return_debit_seen||'/'||return_debit_reopened FROM zoho_invoices WHERE id='{i}'")
def refresh(i, table='zoho_invoices'): q(f"UPDATE {table} SET balance=balance WHERE id='{i}'")
def bank_payment(i, amount, write_balance=True):
    """A booked bank payment; the booking screen lowers the open amount itself."""
    t, a = U(), U()
    q(f"INSERT INTO bank_transactions(id,status,currency,booking_date) VALUES('{t}','verbucht','EUR',current_date-5); INSERT INTO bank_transaction_allocations(id,bank_transaction_id,invoice_id,allocation_type,allocated_amount,currency) VALUES('{a}','{t}','{i}','rechnung',{amount},'EUR')")
    if write_balance: q(f"UPDATE zoho_invoices SET balance=greatest(balance-{amount},0) WHERE id='{i}'")
    else: refresh(i)
    return t, a
def return_debit(i, amount, original=None, confirmed="now()", status='bestaetigt', reversal=None):
    r = U(); o = f"'{original}'" if original else 'NULL'
    q(f"INSERT INTO bank_return_debits(id,status,confirmed_at,currency) VALUES('{r}','pruefung',NULL,'EUR'); INSERT INTO bank_return_debit_allocations(return_debit_id,invoice_id,original_payment_allocation_id,allocated_amount) VALUES('{r}','{i}',{o},{amount})")
    if reversal: q(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount,currency,reversal_of) VALUES('{reversal[0]}','{i}','ruecklastschrift',-{reversal[2]},'EUR','{reversal[1]}')"); refresh(i)
    q(f"UPDATE bank_return_debits SET status='{status}', confirmed_at={confirmed} WHERE id='{r}'"); refresh(i); return r

# ---------------------------------------------------------------- claim helpers
def claim(scope, record, level, channel, automatic, numbers=None, ids=None, actor=None):
    arr = lambda v: 'NULL' if v is None else "ARRAY[" + ",".join(f"'{x}'" for x in v) + "]::text[]"
    return json.loads(q(f"SELECT finance_dunning_claim('{scope}','{record}','{level}','{channel}',{str(automatic).lower()},{'NULL' if actor is None else repr(actor)+'::uuid'},{arr(ids)},{arr(numbers)})"))
def finish(c, status): return q(f"SELECT finance_dunning_finish('{c}','{status}')")
def age(c, interval): q(f"UPDATE audit_logs SET created_at=now()-interval '{interval}' WHERE id='{c}'")
def op(i, level=2, rcpt='synthetic@example.invalid', user=A):
    return json.loads(q(f"SET test.actor='{user}'; SET test.role='finance'; SELECT fibu_due_date_private.fibu_light_claim_dunning('{i}',{level}::smallint,'{rcpt}','Synthetic',NULL,NULL,NULL)"))
def op_finish(c, status, user=A): return q(f"SET test.actor='{user}'; SET test.role='finance'; SELECT fibu_due_date_private.fibu_light_finish_dunning('{c}','{status}',NULL)")
def reason(r): return 'claimed' if r['claimed'] else r['reason']

q('CREATE DATABASE ' + db, database='postgres')
try:
    inv_cols = "id uuid PRIMARY KEY,invoice_number text,legal_invoice_number text,customer_name text,total numeric,balance numeric,status text,payment_status text,due_date date,last_payment_date date,currency text,source_system text,zoho_invoice_id text,tenant_id uuid,synced_at timestamptz,handed_over_to text,return_debit_seen numeric NOT NULL DEFAULT 0,return_debit_reopened numeric NOT NULL DEFAULT 0"
    q(f"""CREATE SCHEMA auth; CREATE SCHEMA fibu_due_date_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
    CREATE FUNCTION public.can_use_fibu_light() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.role',true)='finance' $$;
    CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
    INSERT INTO app_settings VALUES('bank_return_debit_reopen_since',(now()-interval '20 days')::text);
    CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,action text,module text,record_id text,details jsonb,created_at timestamptz DEFAULT now());
    CREATE FUNCTION public.log_audit_event(a text,m text,r text,d jsonb,b text,c text) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),a,m,r,d) $$;
    CREATE TABLE public.zoho_invoices({inv_cols}); CREATE TABLE public.zoho_recurring_invoices({inv_cols});
    CREATE TABLE public.bank_transactions(id uuid PRIMARY KEY,status text,is_return_debit boolean DEFAULT false,currency text,tenant_id uuid,booking_date date);
    CREATE TABLE public.bank_transaction_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid,invoice_id text,invoice_number text,allocation_type text,allocated_amount numeric,currency text,reversal_of uuid);
    CREATE TABLE public.bank_return_debits(id uuid PRIMARY KEY,status text,confirmed_at timestamptz,currency text,bank_transaction_id uuid,invoice_id text,invoice_number text);
    CREATE TABLE public.bank_return_debit_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),return_debit_id uuid,invoice_id text,invoice_number text,original_payment_allocation_id uuid,allocated_amount numeric);
    CREATE TABLE public.op_light_case_events(id uuid DEFAULT gen_random_uuid(),invoice_id uuid,action text,pause_until date,created_at timestamptz DEFAULT now());
    CREATE TABLE public.op_light_installment_plans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid,total_amount numeric,status text DEFAULT 'active');
    CREATE TABLE public.op_light_installments(id uuid DEFAULT gen_random_uuid(),plan_id uuid,invoice_id uuid,amount numeric,due_date date,paid_at timestamptz);
    CREATE TABLE public.op_light_dunning_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid NOT NULL,invoice_number text,customer_name text,recipient_email text NOT NULL,level smallint NOT NULL,subject text,message text,template text,open_amount numeric,due_date date,send_status text NOT NULL DEFAULT 'sent',error_message text,sent_at timestamptz NOT NULL DEFAULT now(),sent_by uuid DEFAULT auth.uid(),created_at timestamptz NOT NULL DEFAULT now(),track_token uuid);
    CREATE TABLE public.review_hold(ref text);
    CREATE FUNCTION public.bank_invoice_review_hold(p_ids text[], p_nums text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.review_hold h WHERE h.ref = ANY(p_ids) OR h.ref = ANY(p_nums)) $$;""")
    q((here / 'finance-claim-balance-live-functions.sql').read_text())
    # Stand 28.12.2026 20:30 UTC: kanonische Mahnstufen ersetzen den reinen Textvergleich der Stufe.
    q("CREATE TABLE public.collect_stage_config(code text); INSERT INTO collect_stage_config VALUES('pre_due'),('due'),('reminder_friendly'),('dunning_1'),('dunning_2'),('dunning_3'),('call_task')")
    q((here / 'finance-level-hold-functions.sql').read_text().split('-- SECTION hold')[0])
    q("""CREATE TRIGGER zz_a BEFORE INSERT OR UPDATE ON public.zoho_invoices FOR EACH ROW EXECUTE FUNCTION public.bank_invoice_preserve_booked_balance();
    CREATE TRIGGER zz_b BEFORE INSERT OR UPDATE ON public.zoho_recurring_invoices FOR EACH ROW EXECUTE FUNCTION public.bank_invoice_preserve_booked_balance();""")

    # ============================================================ 1. Rücklastschrift und Saldo
    i = invoice(4000, 2893.33)                                   # 1.106,67 außerhalb der Bank bezahlt
    bank_payment(i, 206.67); bank_payment(i, 206.67); t3, a3 = bank_payment(i, 206.67)
    assert bal(i) == 2273.32
    rd = return_debit(i, 211.80, original=a3, reversal=(t3, a3, 206.67))  # Rückgabe inkl. 5,13 Bankentgelt
    assert bal(i) == 2479.99 and marks(i) == '206.67/206.67', (bal(i), marks(i)); passed('return debit reopens only the reversed principal; payments outside the bank and earlier instalments stay')
    refresh(i); refresh(i); assert bal(i) == 2479.99; passed('repeated recalculation does not reopen twice')
    q(f"UPDATE zoho_invoices SET balance=2893.33, synced_at=now() WHERE id='{i}'"); assert bal(i) == 2479.99; passed('source-system sync cannot overwrite the reopened amount')
    q(f"UPDATE zoho_invoices SET balance=balance-100 WHERE id='{i}'"); assert bal(i) == 2379.99; refresh(i); assert bal(i) == 2379.99; passed('later part payment outside the bank is kept')
    bank_payment(i, 206.67); assert bal(i) == 2173.32; refresh(i); assert bal(i) == 2173.32; passed('later bank payment after the return debit is kept')
    q(f"UPDATE zoho_invoices SET return_debit_seen=0, return_debit_reopened=0, balance=balance WHERE id='{i}'"); assert bal(i) == 2173.32 and marks(i) == '206.67/206.67'; passed('marker fields cannot be manipulated from a request')
    q(f"UPDATE bank_return_debits SET status='storniert' WHERE id='{rd}'"); refresh(i); refresh(i)
    assert bal(i) == 1966.65 and marks(i) == '0/0', (bal(i), marks(i)); passed('cancelled return debit takes back exactly its own amount, once')

    i = invoice(500, 0)                                          # Monatsrechnung, per Lastschrift außerhalb des Bankmoduls bezahlt
    return_debit(i, 503)
    assert bal(i) == 500 and q(f"SELECT payment_status FROM zoho_invoices WHERE id='{i}'") in ('Überfällig', 'Offen'); passed('return debit reopens a paid invoice even without a booked bank payment; never above the invoice total')
    t, a = bank_payment(i, 500); assert bal(i) == 0 and q(f"SELECT status FROM zoho_invoices WHERE id='{i}'") == 'paid'; refresh(i); assert bal(i) == 0; passed('payment after the return debit closes the invoice and it stays closed')

    i = invoice(1000, 1000); return_debit(i, 300); assert bal(i) == 1000
    q(f"UPDATE zoho_invoices SET balance=700 WHERE id='{i}'"); refresh(i); assert bal(i) == 700; passed('return debit without a proven earlier payment reopens nothing and does not eat a later payment')

    i = invoice(700, 700); return_debit(i, 700); assert bal(i) == 700 and marks(i) == '700/0'
    q(f"INSERT INTO zoho_invoices(id,invoice_number,total,balance,status,currency,source_system,synced_at) VALUES('{i}','x',700,0,'paid','EUR','syn',now()) ON CONFLICT (id) DO UPDATE SET balance=EXCLUDED.balance, synced_at=EXCLUDED.synced_at")
    assert bal(i) == 700; q(f"UPDATE zoho_invoices SET balance=0 WHERE id='{i}'"); assert bal(i) == 0; refresh(i); assert bal(i) == 0; passed('sync upsert cannot close or re-open an invoice with a return debit; a payment recorded by hand can')
    j = U(); q(f"INSERT INTO zoho_invoices(id,invoice_number,total,balance,status,currency,source_system) VALUES('{j}','n',100,40,'sent','EUR','syn')"); assert bal(j) == 40; passed('a newly created invoice is stored as delivered')

    i = invoice(900, 900); t, a = bank_payment(i, 300); t2, a2 = bank_payment(i, 300); assert bal(i) == 300
    return_debit(i, 100, original=a); assert bal(i) == 400; passed('partial return of one payment reopens only that part')
    return_debit(i, 300, original=a2); assert bal(i) == 700; passed('second return debit on the same invoice adds exactly its own amount')

    i = invoice(600, 0); return_debit(i, 600, confirmed="now()-interval '40 days'"); assert bal(i) == 0; passed('return debits before the agreed cut-off date stay untouched')
    for st in ('storniert', 'doppelt', 'bankfehler'):
        i = invoice(600, 0); return_debit(i, 600, status=st); assert bal(i) == 0
    passed('cancelled, duplicate and bank-error return debits never reopen')
    i = invoice(600, 0); r = U(); q(f"INSERT INTO bank_return_debits(id,status,currency) VALUES('{r}','pruefung','EUR'); INSERT INTO bank_return_debit_allocations(return_debit_id,invoice_id,allocated_amount) VALUES('{r}','{i}',600)"); refresh(i)
    assert bal(i) == 0; passed('return debit still in review changes nothing')

    i = invoice(800, 0, ext='Z1'); m = invoice(800, 0, table='zoho_recurring_invoices', ext='Z1'); return_debit(i, 800); refresh(m, 'zoho_recurring_invoices')
    assert bal(i) == 800 and bal(m, 'zoho_recurring_invoices') == 800; refresh(m, 'zoho_recurring_invoices'); assert bal(m, 'zoho_recurring_invoices') == 800; passed('mirrored invoice follows once')

    i = invoice(1000, 400); t, a = bank_payment(i, 200)             # 400 außerhalb, 200 Bank, Gutschrift 100
    q(f"UPDATE zoho_invoices SET balance=balance-100 WHERE id='{i}'"); assert bal(i) == 100
    r = U(); q(f"INSERT INTO bank_return_debits(id,status,currency) VALUES('{r}','pruefung','EUR'); INSERT INTO bank_return_debit_allocations(return_debit_id,invoice_id,original_payment_allocation_id,allocated_amount) VALUES('{r}','{i}','{a}',200); UPDATE bank_return_debits SET status='bestaetigt',confirmed_at=now() WHERE id='{r}'")
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool: list(pool.map(lambda _: refresh(i), range(8)))
    assert bal(i) == 300 and marks(i) == '200/200', (bal(i), marks(i)); passed('eight parallel recalculations with mixed payment types: reopened exactly once')
    assert int(q("SELECT count(*) FROM audit_logs WHERE action='RETURN_DEBIT_BALANCE_REOPENED' AND (details->>'step')::numeric<>0 AND record_id='%s'" % i)) == 1; passed('one audit entry per actual reopening')

    # ============================================================ 2. Zentrale Mahnreservierung
    n = lambda: ['SYN-' + U()[:8]]
    N = n(); c = claim('finance_reminder', 'K1:EUR', 2, 'email', True, N); assert c['claimed']
    assert [reason(claim('finance_reminder', 'K1:EUR', 2, ch, True, N)) for ch in ('email', 'sms', 'whatsapp', 'letter')] == ['recent'] * 4; passed('same level of the same receivable: no second automatic send through any channel while the first is unconfirmed')
    assert reason(claim('collect_case', 'F1', 'dunning_1', 'sms', True, N)) == 'other_path' and reason(claim('collect_case', 'F1', 'due', 'whatsapp', False, N)) == 'other_path'; passed('another reminder path within 24 hours is refused for the same invoice')
    finish(c['claim_id'], 'sent'); age(c['claim_id'], '3 days')
    assert [reason(claim(s, r, lv, ch, True, N)) for s, r, lv, ch in (('finance_reminder', 'K1:EUR', 2, 'sms'), ('collect_case', 'F1', 'dunning_1', 'whatsapp'), ('cmr_document', 'x', 2, 'email'))] == ['recent'] * 3; passed('within 7 days the same level is refused automatically across channels and paths')
    c3 = claim('collect_case', 'F1', 'dunning_2', 'sms', True, N); assert c3['claimed']; passed('the next level is a new reminder')
    assert reason(claim('collect_case', 'F1', 'dunning_2', 'whatsapp', True, N)) == 'recent'; passed('unclear send result keeps the level reserved')
    assert finish(c3['claim_id'], 'failed') == 't' and claim('collect_case', 'F1', 'dunning_2', 'whatsapp', True, N)['claimed']; passed('explicit refusal releases the level in a controlled way')
    M = n(); c = claim('finance_reminder', 'K2:EUR', 2, 'email', False, M); assert reason(claim('finance_reminder', 'K2:EUR', 2, 'sms', False, M)) == 'recent'
    age(c['claim_id'], '25 hours'); assert claim('finance_reminder', 'K2:EUR', 2, 'sms', False, M)['claimed']; passed('manual reminders keep the 24-hour minimum, also across channels')
    assert reason(claim('finance_reminder', 'K2:EUR', 2, 'email', True, M)) == 'recent'; passed('automatic run does not repeat a level sent by hand within 7 days')
    assert claim('finance_reminder', 'K3:EUR', 2, 'email', True, n())['claimed'] and claim('collect_case', 'F9', 'dunning_1', 'sms', True, n())['claimed']; passed('other due receivables are not blocked')
    c = claim('deposit_order', 'O1', 's1', 'email', False); assert c['claimed'] and reason(claim('deposit_order', 'O1', 's1', 'sms', False)) == 'recent' and claim('deposit_order', 'O1', 's2', 'sms', False)['claimed'] and claim('deposit_order', 'O2', 's1', 'sms', False)['claimed']; passed('deposit reminders without an invoice: one send per order and stage across channels')
    X = n(); assert reason(claim('return_debit_mail', 'R1', 1, 'email', False, X)) == 'claimed' and reason(claim('return_debit', 'R1', 1, 'email', True, X)) == 'recent'; passed('both return-debit senders count as one path')
    H = n(); q(f"INSERT INTO review_hold VALUES('{H[0]}')"); assert reason(claim('finance_reminder', 'K4:EUR', 1, 'email', True, H)) == 'review_hold'; passed('open bank review holds the invoice')

    # Offene Posten Light: E-Mail und SMS
    i = invoice(100, 100); o = op(i); assert o['claimed'] and reason(op(i, rcpt='+490000000000')) == 'recent'; passed('OP Light: same level by SMS after e-mail is refused')
    assert reason(claim('finance_reminder', 'K5:EUR', 2, 'email', True, ids=[i])) == 'other_path'; passed('OP Light reminder blocks other paths for 24 hours')
    i = invoice(100, 100); o = op(i, rcpt='+490000000000'); k = o['claim_id']
    assert reason(claim('op_light_sms', k, 3, 'sms', False, ids=[i], actor=A)) == 'no_reservation' and reason(claim('op_light_sms', k, 2, 'sms', False, ids=[i], actor=B)) == 'no_reservation' and reason(claim('op_light_sms', k, 2, 'sms', False, ids=[U()], actor=A)) == 'no_reservation' and reason(claim('op_light_sms', U(), 2, 'sms', False, ids=[i], actor=A)) == 'no_reservation'
    passed('OP Light SMS needs its own open reservation: wrong level, user, invoice or unknown reservation is refused')
    s = claim('op_light_sms', k, 2, 'sms', False, ids=[i], actor=A); assert s['claimed'] and reason(claim('op_light_sms', k, 2, 'sms', False, ids=[i], actor=A)) == 'recent'; passed('one reservation authorizes exactly one SMS')
    finish(s['claim_id'], 'sent'); op_finish(k, 'sent'); assert reason(op(i)) == 'recent' and op(i, level=3)['claimed']; passed('OP Light: after the SMS the same level by e-mail is refused, the next level is allowed')
    i = invoice(100, 100); e = op(i, level=1); op_finish(e['claim_id'], 'sent'); o = op(i, level=2, rcpt='+490000000000')
    assert o['claimed'] and claim('op_light_sms', o['claim_id'], 2, 'sms', False, ids=[i], actor=A)['claimed']; passed('OP Light: a higher level by SMS on the same day is allowed in both directions')
    i = invoice(100, 100); e = op(i); assert reason(claim('op_light_sms', e['claim_id'], 2, 'sms', False, ids=[i], actor=A)) == 'no_reservation'; passed('an e-mail reservation cannot be used to send an SMS')
    i = invoice(100, 100); o = op(i, rcpt='+490000000000'); q(f"UPDATE op_light_dunning_log SET sent_at=now()-interval '20 minutes' WHERE id='{o['claim_id']}'")
    assert reason(claim('op_light_sms', o['claim_id'], 2, 'sms', False, ids=[i], actor=A)) == 'no_reservation'; passed('an old reservation no longer authorizes an SMS')
    i = invoice(100, 100); assert claim('op_light_sms_invoice', i, 'zahlungserinnerung', 'sms', False, ids=[i], actor=A)['claimed'] and reason(op(i)) == 'other_path'; passed('direct reminder SMS blocks OP Light for 24 hours')

    # Gleichzeitige Anfragen
    R = n(); jobs = [('finance_reminder', 'K7:EUR', 'email', 2), ('finance_reminder', 'K7:EUR', 'sms', 2), ('collect_case', 'F7', 'sms', 'dunning_1'), ('collect_case', 'F7', 'whatsapp', 'dunning_1'), ('op_light_sms_invoice', 'x7', 'sms', 'zahlungserinnerung'), ('rz_reminder', 'r7', 'email', 'erinnerung')] * 4
    with concurrent.futures.ThreadPoolExecutor(max_workers=24) as pool:
        res = list(pool.map(lambda j: claim(j[0], j[1], j[3], j[2], True, R)['claimed'], jobs))
    assert res.count(True) == 1 and int(q(f"SELECT count(*) FROM audit_logs WHERE action='dunning_claim' AND details->'invoice_tokens' ? '{R[0].upper()}'")) == 1, res; passed('24 simultaneous requests over 4 paths and 3 channels: exactly one reservation')
    jobs = [('deposit_order', 'O7', ch) for ch in ('email', 'sms', 'whatsapp')] * 6
    with concurrent.futures.ThreadPoolExecutor(max_workers=18) as pool:
        res = list(pool.map(lambda j: claim(j[0], j[1], 's1', j[2], True)['claimed'], jobs))
    assert res.count(True) == 1, res; passed('18 simultaneous deposit reminders without an invoice: exactly one reservation')
    i = invoice(100, 100)
    def mixed(k): return op(i, rcpt='+490000000000' if k % 3 == 0 else 'synthetic@example.invalid')['claimed'] if k % 2 else claim('finance_reminder', 'K8:EUR', 2, 'email', True, ids=[i])['claimed']
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool: res = list(pool.map(mixed, range(16)))
    assert res.count(True) == 1, res; passed('16 simultaneous OP Light and automatic requests for one invoice: exactly one reservation')
    print(f'{checks} checks passed; nothing sent, nothing booked')
finally:
    subprocess.run(base + ['-d', 'postgres', '-c', f'DROP DATABASE IF EXISTS {db} WITH (FORCE)'], capture_output=True)
