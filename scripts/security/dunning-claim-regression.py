"""Isolated acceptance of the earlier OP Light reminder claim (kept for its eligibility checks; the cross-channel rule is covered by finance-claim-balance-regression.py).
Synthetic rows in a disposable local database only; nothing is sent anywhere."""
import os, pathlib, subprocess, uuid, json, concurrent.futures
here = pathlib.Path(__file__).resolve().parent
host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'): raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
db = 'claim_' + uuid.uuid4().hex
base = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'), '-U', 'nobody', '-v', 'ON_ERROR_STOP=1', '-At']
def q(sql, expected=None, database=None):
    r = subprocess.run(base + ['-d', database or db, '-c', sql], capture_output=True, text=True)
    if expected is None: assert r.returncode == 0, r.stderr
    else: assert r.returncode != 0 and expected in r.stderr, r.stderr
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
checks = 0
def passed(n):
    global checks; checks += 1; print('PASS', n)
A, B = str(uuid.uuid4()), str(uuid.uuid4())
def as_(user, role='finance'): return f"SET test.actor='{user}'; SET test.role='{role}'; "
def inv(balance=100, status='sent', handed=None):
    i = str(uuid.uuid4()); h = f"'{handed}'" if handed else 'NULL'
    q(f"INSERT INTO zoho_invoices(id,invoice_number,customer_name,balance,total,status,due_date,handed_over_to) VALUES('{i}','SYN-{i[:6]}','Synthetic',{balance},100,'{status}',current_date-40,{h})"); return i
def claim(i, level=4, rcpt='synthetic@example.invalid', user=A, expected=None, role='finance'):
    out = q(as_(user, role) + f"SELECT fibu_light_claim_dunning('{i}',{level}::smallint,'{rcpt}','Synthetic subject',NULL,NULL,NULL)", expected)
    return json.loads(out) if expected is None else None
def finish(c, status, user=A): return q(as_(user) + f"SELECT fibu_light_finish_dunning('{c}','{status}',NULL)")
def rows(i, status=None): return int(q(f"SELECT count(*) FROM op_light_dunning_log WHERE invoice_id='{i}'" + (f" AND send_status='{status}'" if status else '')))
q('CREATE DATABASE ' + db, database='postgres')
try:
    q("""CREATE SCHEMA auth; CREATE SCHEMA fibu_due_date_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
    CREATE FUNCTION public.can_use_fibu_light() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.role',true)='finance' $$;
    CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
    CREATE TABLE public.audit_logs(id uuid DEFAULT gen_random_uuid(),user_id uuid,action text,details jsonb,created_at timestamptz DEFAULT now());
    CREATE FUNCTION public.log_audit_event(a text,m text,r text,d jsonb,b text,c text) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.audit_logs(user_id,action,details) VALUES(auth.uid(),a,d) $$;
    CREATE TABLE public.zoho_invoices(id uuid PRIMARY KEY,invoice_number text,legal_invoice_number text,customer_name text,balance numeric,total numeric,status text,due_date date,handed_over_to text);
    CREATE TABLE public.op_light_case_events(id uuid DEFAULT gen_random_uuid(),invoice_id uuid,action text,pause_until date,created_at timestamptz DEFAULT now());
    CREATE TABLE public.op_light_installment_plans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid,total_amount numeric,status text DEFAULT 'active');
    CREATE TABLE public.op_light_installments(id uuid DEFAULT gen_random_uuid(),plan_id uuid,invoice_id uuid,amount numeric,due_date date,paid_at timestamptz);
    CREATE TABLE public.op_light_dunning_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id uuid NOT NULL,invoice_number text,customer_name text,recipient_email text NOT NULL,level smallint NOT NULL CHECK (level BETWEEN 1 AND 4),subject text,message text,template text,open_amount numeric,due_date date,send_status text NOT NULL DEFAULT 'sent',error_message text,sent_at timestamptz NOT NULL DEFAULT now(),sent_by uuid DEFAULT auth.uid(),created_at timestamptz NOT NULL DEFAULT now(),track_token uuid,opened_at timestamptz,last_opened_at timestamptz,open_count integer NOT NULL DEFAULT 0);""")
    q("""CREATE TABLE public.review_hold(invoice_id text);
    CREATE FUNCTION public.bank_invoice_review_hold(p_ids text[], p_nums text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.review_hold h WHERE h.invoice_id = ANY(p_ids)) $$;""")
    q((here / 'dunning-claim-functions.sql').read_text().split('-- GRANTS')[0])
    i = inv(); c = claim(i); assert c['claimed'] and c['idempotency_key'] == 'op-light-dunning-' + c['claim_id'] and rows(i, 'claimed') == 1
    passed('first reminder is claimed before sending, with a stable send key')
    assert claim(i)['reason'] == 'recent' and rows(i) == 1; passed('second attempt while the first is unconfirmed is refused (no automatic resend)')
    assert finish(c['claim_id'], 'sent', user=B) == 'f'; passed('another user cannot complete a foreign claim')
    assert finish(c['claim_id'], 'sent') == 't' and rows(i, 'sent') == 1 and finish(c['claim_id'], 'failed') == 'f'; passed('claim completed once; a sent reminder cannot be turned into failed')
    assert q("SELECT count(*) FROM audit_logs WHERE action='FIBU_LIGHT_DUNNING'") == '1'; passed('completion writes the existing audit event once')
    assert claim(i)['reason'] == 'recent'; passed('same invoice, level and channel within the interval is refused after a confirmed send')
    assert claim(i, level=3)['claimed']; passed('another level is a separate reminder')
    # Superseded 28.12.2026: the same level is refused across channels; see finance-claim-balance-regression.py (live definitions).
    q(f"UPDATE op_light_dunning_log SET sent_at=now()-interval '25 hours' WHERE invoice_id='{i}' AND level=4 AND recipient_email LIKE '%@%'")
    assert claim(i)['claimed']; passed('after the minimum interval a new reminder period is allowed')
    q("INSERT INTO app_settings VALUES('op_light_dunning_min_interval_hours','168')")
    i = inv(); c = claim(i); finish(c['claim_id'], 'sent'); q(f"UPDATE op_light_dunning_log SET sent_at=now()-interval '25 hours' WHERE invoice_id='{i}'")
    assert claim(i)['reason'] == 'recent'; passed('configured longer interval is enforced')
    q("DELETE FROM app_settings")
    i = inv(); c = claim(i); assert finish(c['claim_id'], 'failed') == 't' and claim(i)['claimed']; passed('explicitly failed send does not block a new attempt')
    for name, i, reason in [('paid invoice', inv(balance=0), 'paid'), ('cancelled invoice', inv(status='void'), 'invalid'), ('handed-over claim', inv(handed='anwalt'), 'handed_over')]:
        assert claim(i)['reason'] == reason and rows(i) == 0; passed(f'{name}: no reminder claimed')
    i = inv(); q(f"INSERT INTO op_light_case_events(invoice_id,action) VALUES('{i}','set')"); assert claim(i)['reason'] == 'case_active'
    q(f"INSERT INTO op_light_case_events(invoice_id,action,created_at) VALUES('{i}','clear',now()+interval '1 second')"); assert claim(i)['claimed']
    passed('active clarification blocks; a lifted clarification allows again')
    i = inv(); q(f"INSERT INTO op_light_case_events(invoice_id,action,pause_until) VALUES('{i}','set',current_date-1)"); assert claim(i)['claimed']; passed('expired pause no longer blocks')
    i = inv(); c = claim(i); q(f"UPDATE zoho_invoices SET balance=0 WHERE id='{i}'"); finish(c['claim_id'], 'failed'); assert claim(i)['reason'] == 'paid'; passed('payment received between attempts stops the reminder')
    def plan(i, status='active'):
        pl = str(uuid.uuid4()); q(f"INSERT INTO op_light_installment_plans(id,invoice_id,total_amount,status) VALUES('{pl}','{i}',100,'{status}'); INSERT INTO op_light_installments(plan_id,invoice_id,amount,due_date) VALUES('{pl}','{i}',50,current_date+10),('{pl}','{i}',50,current_date+40)"); return pl
    i = inv(); pl = plan(i); assert claim(i)['reason'] == 'plan_active' and rows(i) == 0; passed('plan before the first due date blocks the reminder')
    q(f"UPDATE op_light_installments SET due_date=current_date-1 WHERE plan_id='{pl}' AND due_date=current_date+10"); assert claim(i)['claimed']; passed('missed installment (no payment received) allows the reminder')
    i = inv(); pl = plan(i); q(f"UPDATE op_light_installments SET due_date=current_date-1 WHERE plan_id='{pl}' AND due_date=current_date+10; UPDATE zoho_invoices SET balance=50 WHERE id='{i}'")
    assert claim(i)['reason'] == 'plan_active'; passed('paid first installment keeps the plan lock after its due date')
    q(f"UPDATE zoho_invoices SET balance=70 WHERE id='{i}'"); assert claim(i)['claimed']; passed('partially paid overdue installment allows the reminder')
    i = inv(); plan(i, 'replaced'); assert claim(i)['claimed']; passed('replaced plan does not block')
    i = inv(); q(f"INSERT INTO review_hold VALUES('{i}')"); assert claim(i)['reason'] == 'review_hold' and rows(i) == 0
    q('DELETE FROM review_hold'); assert claim(i)['claimed']; passed('open bank review holds the invoice; a completed review allows the reminder')
    claim(inv(), role='readonly', expected='Keine Berechtigung'); claim(str(uuid.uuid4()), expected='nicht gefunden'); claim(inv(), level=5, expected='Mahnstufe'); claim(inv(), rcpt=' ', expected='Mahnstufe')
    passed('role gate, unknown invoice, invalid level and empty recipient rejected')
    q(as_(A) + f"SELECT fibu_light_finish_dunning('{uuid.uuid4()}','claimed',NULL)", 'Unzulaessiger'); passed('claim cannot be re-opened through completion')
    i = inv()
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        res = list(pool.map(lambda _: claim(i)['claimed'], range(8)))
    assert res.count(True) == 1 and rows(i) == 1, res; passed('eight parallel attempts: exactly one claim')
    print(f'{checks} checks passed; nothing sent')
finally:
    subprocess.run(base + ['-d', 'postgres', '-c', f'DROP DATABASE IF EXISTS {db}'], capture_output=True)
