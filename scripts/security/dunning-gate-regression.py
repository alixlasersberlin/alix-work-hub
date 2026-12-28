"""Isolated acceptance of the per-invoice review hold and the shared reminder claim for server-side send paths.
Synthetic rows in a disposable local database only; nothing is sent anywhere."""
import os, pathlib, subprocess, uuid, json, concurrent.futures
here = pathlib.Path(__file__).resolve().parent
host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'): raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
db = 'gate_' + uuid.uuid4().hex
base = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'), '-U', 'nobody', '-v', 'ON_ERROR_STOP=1', '-At']
def q(sql, expected=None, database=None):
    r = subprocess.run(base + ['-d', database or db, '-c', sql], capture_output=True, text=True)
    if expected is None: assert r.returncode == 0, r.stderr
    else: assert r.returncode != 0 and expected in r.stderr, r.stderr
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
checks = 0
def passed(n):
    global checks; checks += 1; print('PASS', n)
def arr(xs): return 'ARRAY[' + ','.join(f"'{x}'" for x in xs) + ']::text[]' if xs else 'NULL'
def hold(ids=(), nums=()): return q(f"SELECT bank_invoice_review_hold({arr(ids)},{arr(nums)})") == 't'
def claim(record, level='1', channel='email', auto=True, scope='return_debit', ids=(), nums=(), expected=None):
    out = q(f"SELECT finance_dunning_claim('{scope}','{record}','{level}','{channel}',{str(auto).lower()},NULL,{arr(ids)},{arr(nums)})", expected)
    return json.loads(out) if expected is None else None
def finish(c, status): return q(f"SELECT finance_dunning_finish('{c}','{status}')")
def age(record, hours): q(f"UPDATE audit_logs SET created_at=now()-interval '{hours} hours' WHERE action='dunning_claim' AND record_id LIKE '%|{record}|%'")
def tx(source=None):
    t = str(uuid.uuid4()); raw = f"'{{\"source\":\"{source}\"}}'" if source else "'{}'"
    q(f"INSERT INTO bank_transactions(id,raw_data) VALUES('{t}',{raw}::jsonb)"); return t
q('CREATE DATABASE ' + db, database='postgres')
try:
    q("""CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
    CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,action text,module text,record_id text,details jsonb,created_at timestamptz DEFAULT now());
    CREATE TABLE public.bank_transactions(id uuid PRIMARY KEY,raw_data jsonb);
    CREATE TABLE public.bank_audit_log(id uuid DEFAULT gen_random_uuid(),bank_transaction_id uuid,action text);
    CREATE TABLE public.bank_return_debits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid,invoice_id text,invoice_number text);
    CREATE TABLE public.bank_return_debit_allocations(id uuid DEFAULT gen_random_uuid(),return_debit_id uuid,invoice_id text,invoice_number text);
    CREATE TABLE public.bank_transaction_allocations(id uuid DEFAULT gen_random_uuid(),bank_transaction_id uuid,invoice_id text,invoice_number text);""")
    q((here / 'dunning-gate-functions.sql').read_text().split('-- GRANTS')[0])
    # --- per-invoice review hold
    i1, i2, i3, i4 = (str(uuid.uuid4()) for _ in range(4))
    m = tx('manual_return_debit'); q(f"INSERT INTO bank_return_debits(bank_transaction_id,invoice_id,invoice_number) VALUES('{m}','{i1}','SYN-1')")
    assert hold(ids=[i1]) and hold(nums=['syn-1 ']) and not hold(ids=[i2]) and not hold(); passed('invoice of a manual return debit is held by id and by number; others are not')
    m2 = tx('manual_return_debit'); rd = str(uuid.uuid4()); q(f"INSERT INTO bank_return_debits(id,bank_transaction_id) VALUES('{rd}','{m2}'); INSERT INTO bank_return_debit_allocations(return_debit_id,invoice_id,invoice_number) VALUES('{rd}','{i2}','SYN-2')")
    assert hold(ids=[i2]); passed('invoice linked only through a return-debit allocation is held')
    o = tx(); q(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,invoice_number) VALUES('{o}','{i3}','SYN-3')")
    assert not hold(ids=[i3]); q(f"INSERT INTO bank_audit_log(bank_transaction_id,action) VALUES('{o}','auszugszeile_pruefliste')"); assert hold(ids=[i3]) and hold(nums=['SYN-3'])
    passed('ordinary payment does not hold; a statement line on the review list holds its invoice')
    n = tx(); q(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id) VALUES('{n}','{i4}')"); assert not hold(ids=[i4]); passed('unrelated bank transaction never holds')
    q(f"INSERT INTO bank_audit_log(bank_transaction_id,action) VALUES('{m}','einzelpruefung_abgeschlossen')"); assert not hold(ids=[i1]) and hold(ids=[i2]) and hold(ids=[i3])
    passed('completed single review releases exactly that case')
    assert hold(ids=[i4, i2]); passed('one held invoice in a group holds the whole reminder')
    # --- shared claim
    r = str(uuid.uuid4()); c = claim(r); assert c['claimed'] and c['idempotency_key'] == 'dunning-' + c['claim_id']; passed('first reminder is claimed with a stable send key')
    assert claim(r)['reason'] == 'recent'; passed('unconfirmed send blocks a repeat (no automatic resend)')
    assert finish(c['claim_id'], 'sent') == 't' and finish(c['claim_id'], 'failed') == 'f'; passed('claim is completed exactly once')
    age(r, 25); assert claim(r)['reason'] == 'recent' and claim(r)['interval_hours'] == 168; passed('automatic repeat of the same level is refused inside seven days')
    assert claim(r, auto=False)['claimed']; passed('manual repeat is allowed after its own double-send window')
    assert claim(r, auto=False)['reason'] == 'recent'; passed('manual double click is refused')
    age(r, 169); assert claim(r)['claimed']; passed('automatic repeat is allowed after seven days')
    r = str(uuid.uuid4()); c = claim(r); assert finish(c['claim_id'], 'failed') == 't' and claim(r)['claimed']; passed('explicitly failed send frees the reminder')
    r = str(uuid.uuid4()); assert claim(r)['claimed'] and claim(r, level='2')['claimed'] and claim(r, channel='sms')['claimed'] and claim(r, scope='collect_case')['claimed']
    passed('other level, channel or process is a separate reminder')
    r = str(uuid.uuid4()); assert claim(r, ids=[i2])['reason'] == 'review_hold' and q(f"SELECT count(*) FROM audit_logs WHERE record_id LIKE '%{r}%'") == '0'; passed('held invoice: nothing claimed')
    assert claim(r, nums=['SYN-3'])['reason'] == 'review_hold' and claim(r, ids=[i1])['claimed']; passed('hold by number blocks; released case can be claimed')
    q("INSERT INTO app_settings VALUES('dunning_auto_min_interval_hours','240')"); r = str(uuid.uuid4()); claim(r); age(r, 200); assert claim(r)['reason'] == 'recent'
    q("UPDATE app_settings SET value='kaputt'"); assert claim(r)['claimed']; q('DELETE FROM app_settings'); passed('configured interval is enforced; an unreadable setting falls back to seven days')
    for bad in [("''", "'x'", "'1'", "'email'"), ("'s'", "''", "'1'", "'email'"), ("'s'", "'x'", "''", "'email'"), ("'s'", "'x'", "'1'", "'fax'"), ("'s'", "'a|b'", "'1'", "'email'")]:
        q(f"SELECT finance_dunning_claim({bad[0]},{bad[1]},{bad[2]},{bad[3]},true)", 'unvollstaendig')
    q(f"SELECT finance_dunning_finish('{uuid.uuid4()}','claimed')", 'Unzulaessiger'); assert finish(str(uuid.uuid4()), 'sent') == 'f'; passed('incomplete claims, unknown channels and unknown claim ids are rejected')
    r = str(uuid.uuid4())
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool: res = list(pool.map(lambda _: claim(r)['claimed'], range(8)))
    assert res.count(True) == 1, res; passed('eight parallel attempts: exactly one claim')
    c = claim(str(uuid.uuid4()))
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool: res = list(pool.map(lambda k: finish(c['claim_id'], 'sent' if k % 2 else 'failed'), range(6)))
    assert res.count('t') == 1, res; passed('six parallel completions: exactly one result')
    print(f'{checks} checks passed; nothing sent')
finally:
    q(f'DROP DATABASE IF EXISTS {db} WITH (FORCE)', database='postgres')
