"""Local PostgreSQL integration tests, synthetic fixtures only.
Run against a disposable server: python3 scripts/security/bank-allocation-guard-regression.py
The script refuses remote hosts. It loads the actual migration's trigger, not a mock.
"""
import os
import pathlib
import subprocess
import uuid
import concurrent.futures

host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'):
    raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
args = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'),
        '-U', 'nobody', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At']

def sql(text, ok=True):
    r = subprocess.run(args + ['-c', text], capture_output=True, text=True)
    if ok and r.returncode:
        raise AssertionError(r.stderr)
    if not ok:
        assert r.returncode and 'bereits zugeordnet' in r.stderr, r.stderr
    return r

def insert(tx, inv, amount, kind='rechnung'):
    return f"INSERT INTO public.bank_transaction_allocations(id,bank_transaction_id,invoice_id,allocated_amount,allocation_type) VALUES ('{uuid.uuid4()}','{tx}','{inv}',{amount},'{kind}');"

def transaction():
    tx = str(uuid.uuid4())
    sql(f"INSERT INTO public.bank_transactions VALUES ('{tx}')")
    return tx

# Tables must be fixtures only, with no real financial columns/data.
assert sql("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='bank_transactions'").stdout.strip() == '1'
sql("ALTER TABLE public.bank_transaction_allocations ADD COLUMN IF NOT EXISTS allocation_type text DEFAULT 'rechnung'")
# Load the real deployed SQL from the migration; never rebuild the trigger in Python.
root = pathlib.Path(__file__).resolve().parents[2]
files = sorted((root / 'supabase/migrations').glob('*.sql'))
actual = [p for p in files if 'FUNCTION public.bank_allocation_duplicate_guard()' in p.read_text()]
assert actual, 'Actual migration missing'
migration = '\n'.join(p.read_text() for p in actual)
sql('DROP TRIGGER IF EXISTS bank_alloc_no_duplicate ON public.bank_transaction_allocations; ' + migration)

tx = transaction()
sql(insert(tx, 'invoice-1', 400))
sql(insert(tx, 'invoice-1', 400), ok=False)
print('PASS repeated allocation blocked')
sql(insert(transaction(), 'invoice-1', 400))
print('PASS second real bank transaction allowed')
sql(insert(tx, 'invoice-2', 20))
print('PASS separate invoice allocation allowed')
sql(insert(tx, 'invoice-1', -400))
sql(insert(tx, 'invoice-1', 400))
print('PASS reversal and subsequent reallocation allowed')
sql(f"UPDATE public.bank_transaction_allocations SET note='synthetic evidence' WHERE bank_transaction_id='{tx}'")
print('PASS metadata updates allowed')
sql(f"UPDATE public.bank_transaction_allocations SET allocated_amount=401 WHERE bank_transaction_id='{tx}' AND allocated_amount=400", ok=False)
print('PASS changing legacy positive duplicates blocked')
# Multiple rows in one statement must not evade the guard.
tx2 = transaction()
q = f"INSERT INTO public.bank_transaction_allocations(id,bank_transaction_id,invoice_id,allocated_amount,allocation_type) VALUES ('{uuid.uuid4()}','{tx2}','multi',10,'rechnung'),('{uuid.uuid4()}','{tx2}','multi',10,'rechnung');"
sql(q, ok=False)
assert sql(f"SELECT count(*) FROM public.bank_transaction_allocations WHERE bank_transaction_id='{tx2}'").stdout.strip() == '0'
print('PASS duplicate bulk statement rolled back')
# Start two independent concurrent sessions. Their parent-row lock serializes inserts.
for n in range(5):
    t = transaction()
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(sql, 'BEGIN; ' + insert(t,'parallel',100) + ' SELECT pg_sleep(0.15); COMMIT;', True) for _ in range(2)]
        outcomes = []
        for f in futures:
            try: f.result(); outcomes.append(True)
            except AssertionError as e:
                assert 'bereits zugeordnet' in str(e), str(e)
                outcomes.append(False)
    assert sorted(outcomes) == [False, True], outcomes
    assert sql(f"SELECT count(*) FROM public.bank_transaction_allocations WHERE bank_transaction_id='{t}'").stdout.strip() == '1'
print('PASS concurrent sessions: one accepted, one rejected (5 runs)')
r = subprocess.run(args + ['-c', 'BEGIN ISOLATION LEVEL REPEATABLE READ; ' + insert(transaction(),'repeatable',100) + ' COMMIT;'], capture_output=True, text=True)
assert r.returncode and 'READ COMMITTED' in r.stderr, r.stderr
print('PASS unsafe repeatable-read isolation rejected')
t = transaction()
sql(insert(t, 'partial-return', 100))
sql(insert(t, 'partial-return', -50, 'ruecklastschrift'))
sql(insert(t, 'partial-return', 50, 'gegenbuchung'))
assert sql(f"SELECT sum(allocated_amount) FROM public.bank_transaction_allocations WHERE bank_transaction_id='{t}'").stdout.strip() == '100'
sql(insert(t, 'partial-return', 100, 'invoice'), ok=False)
print('PASS partial return cancellation preserves positive counter-booking; duplicate payment still blocked')
sql(f"UPDATE public.bank_transaction_allocations SET allocation_type='rechnung' WHERE bank_transaction_id='{t}' AND allocation_type='gegenbuchung'", ok=False)
print('PASS reclassifying counter-booking as another payment blocked')
print('11 integration scenarios passed; no production writes')
