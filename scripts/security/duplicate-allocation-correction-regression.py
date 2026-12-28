"""Isolated acceptance of the one-off duplicate-allocation correction.
Runs the exact correction statement and the verbatim live trigger chain against
synthetic rows in a disposable local database. Refuses any non-local host.
"""
import os, pathlib, subprocess, uuid
here = pathlib.Path(__file__).resolve().parent
host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'):
    raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
db = 'dupfix_' + uuid.uuid4().hex
base = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'), '-U', 'nobody', '-v', 'ON_ERROR_STOP=1', '-At']

def q(sql, expected=None, database=None):
    r = subprocess.run(base + ['-d', database or db, '-c', sql], capture_output=True, text=True)
    if expected is None:
        assert r.returncode == 0, r.stderr
    else:
        assert r.returncode != 0 and expected in r.stderr, r.stderr
    return r.stdout.strip()

TEMPLATE = (here / 'duplicate-allocation-correction.sql').read_text()
def correction(targets):
    rows = ',\n'.join(f"('{a}'::uuid,'{t}'::uuid,'{i}'::text,{amt}::numeric)" for a, t, i, amt in targets)
    return TEMPLATE.replace('__TARGETS__', rows)

checks = 0
def passed(name):
    global checks
    checks += 1
    print('PASS', name)

def legacy_case(amount, table='zoho_invoices', allocs=None, tx_amount=None):
    """Creates a paid invoice and legacy rows inserted before the guards existed."""
    inv, tx = str(uuid.uuid4()), str(uuid.uuid4())
    q(f"INSERT INTO bank_transactions(id,amount,currency,status,booking_date) VALUES('{tx}',{tx_amount or amount},'EUR','verbucht','2026-08-17')")
    q(f"ALTER TABLE {table} DISABLE TRIGGER USER; INSERT INTO {table}(id,source_system,zoho_invoice_id,currency,total,balance,status,payment_status,last_payment_date,invoice_number) VALUES('{inv}','zoho_eu_1','z-{inv}','EUR',{amount},0,'paid','Bezahlt','2026-08-17','SYN-{inv[:8]}'); ALTER TABLE {table} ENABLE TRIGGER USER")
    ids = []
    q('ALTER TABLE bank_transaction_allocations DISABLE TRIGGER USER')
    for n, (kind, amt, rev) in enumerate(allocs or [('rechnung', amount, None), ('rechnung', amount, None)]):
        a = str(uuid.uuid4()); ids.append(a)
        ref = f"'{ids[rev]}'" if rev is not None else 'NULL'
        q(f"INSERT INTO bank_transaction_allocations(id,bank_transaction_id,invoice_id,invoice_number,allocation_type,allocated_amount,currency,reversal_of,created_at) VALUES('{a}','{tx}','{inv}','SYN','{kind}',{amt},'EUR',{ref},now()+interval '{n} seconds')")
    q('ALTER TABLE bank_transaction_allocations ENABLE TRIGGER USER')
    return inv, tx, ids

def net(tx): return q(f"SELECT sum(allocated_amount) FROM bank_transaction_allocations WHERE bank_transaction_id='{tx}'")
def count(tx): return q(f"SELECT count(*) FROM bank_transaction_allocations WHERE bank_transaction_id='{tx}'")
def invoice(table, inv): return q(f"SELECT balance::numeric(12,2)||'|'||status||'|'||last_payment_date FROM {table} WHERE id='{inv}'")

q('CREATE DATABASE ' + db, database='postgres')
try:
    for f in ['duplicate-correction-fixtures.sql', 'duplicate-correction-live-functions.sql', 'duplicate-correction-triggers.sql']:
        q((here / f).read_text())

    for table, amount in [('zoho_recurring_invoices', 448.34), ('zoho_invoices', 414.59), ('zoho_recurring_invoices', 208.13)]:
        inv, tx, ids = legacy_case(amount, table)
        before = q(f"SELECT md5(string_agg(a::text,'|' ORDER BY id)) FROM bank_transaction_allocations a WHERE id IN ('{ids[0]}','{ids[1]}')")
        q(correction([(ids[1], tx, inv, amount)]))
        assert count(tx) == '3' and float(net(tx)) == amount
        assert q(f"SELECT allocation_type||'|'||allocated_amount||'|'||reversal_of FROM bank_transaction_allocations WHERE bank_transaction_id='{tx}' AND allocated_amount<0") == f'gegenbuchung|-{amount}|{ids[1]}'
        assert before == q(f"SELECT md5(string_agg(a::text,'|' ORDER BY id)) FROM bank_transaction_allocations a WHERE id IN ('{ids[0]}','{ids[1]}')")
        assert invoice(table, inv) == '0.00|paid|2026-08-17', invoice(table, inv)
        assert q(f"SELECT count(*) FROM audit_logs WHERE action='PAYMENT_ASSIGNED' AND details->>'reversal_of'='{ids[1]}'") == '1'
        assert q("SELECT count(*) FROM audit_logs WHERE action IN ('BANK_PAYMENT_BALANCE_RECONCILED','RETURN_DEBIT_BALANCE_REOPENED')") == '0'
        passed(f'{amount}: one signed counter-entry, originals untouched, invoice stays paid, audit written')
        q(correction([(ids[1], tx, inv, amount)]))
        assert count(tx) == '3'
        passed(f'{amount}: second run changes nothing')
        q(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount,currency) VALUES('{tx}','{inv}','rechnung',{amount},'EUR')", 'bestätigten Bankbetrag')
        passed(f'{amount}: re-booking the same bank entry is still rejected')

    inv, tx, ids = legacy_case(100)
    q(correction([(ids[0], tx, inv, 100)])); assert count(tx) == '2'
    passed('older original allocation is never the one reversed')
    q(correction([(ids[1], tx, inv, 99.99)])); assert count(tx) == '2'
    passed('amount mismatch: no change')
    q(correction([(ids[1], str(uuid.uuid4()), inv, 100)])); assert count(tx) == '2'
    passed('different bank entry: no change')

    inv, tx, ids = legacy_case(312.41, allocs=[('rechnung', 312.41, None), ('gegenbuchung', -312.41, 0), ('rechnung', 312.41, None)])
    q(correction([(ids[2], tx, inv, 312.41)])); assert count(tx) == '3' and float(net(tx)) == 312.41
    passed('already balanced case (+/-/+) is left alone')

    inv, tx, ids = legacy_case(100, allocs=[('rechnung', 100, None)])
    q(correction([(ids[0], tx, inv, 100)])); assert count(tx) == '1'
    passed('single genuine payment: no change')

    inv, tx, ids = legacy_case(100)
    tx2 = str(uuid.uuid4())
    q(f"INSERT INTO bank_transactions(id,amount,currency,status,booking_date) VALUES('{tx2}',100,'EUR','verbucht','2026-09-01')")
    q(f"ALTER TABLE bank_transaction_allocations DISABLE TRIGGER USER; INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocated_amount) VALUES('{tx2}','{inv}',100); ALTER TABLE bank_transaction_allocations ENABLE TRIGGER USER")
    q(correction([(ids[1], tx, inv, 100)])); assert count(tx) == '2'
    passed('invoice with a further genuine payment stays for manual review')

    inv, tx, ids = legacy_case(100)
    q(f"INSERT INTO bank_return_debit_allocations(return_debit_id,invoice_id,allocated_amount) VALUES(gen_random_uuid(),'{inv}',100)")
    q(correction([(ids[1], tx, inv, 100)])); assert count(tx) == '2'
    passed('invoice with a return debit stays for manual review')

    inv, tx, ids = legacy_case(100, tx_amount=200)
    q(correction([(ids[1], tx, inv, 100)])); assert count(tx) == '2'
    passed('bank entry covering two invoice amounts (possible genuine double payment): no change')

    a = legacy_case(50); b = legacy_case(60); c = legacy_case(70, allocs=[('rechnung', 70, None)])
    q(correction([(a[2][1], a[1], a[0], 50), (b[2][1], b[1], b[0], 60), (c[2][0], c[1], c[0], 70)]))
    assert (count(a[1]), count(b[1]), count(c[1])) == ('3', '3', '1')
    passed('combined statement corrects only the proven cases')
    print(f'{checks} isolated correction scenarios passed; no production rows touched')
finally:
    q('DROP DATABASE ' + db, database='postgres')
