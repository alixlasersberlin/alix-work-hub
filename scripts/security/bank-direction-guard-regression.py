"""Isolated PostgreSQL test of the customer-payment direction/company guard. Synthetic rows only.
Run: python3 scripts/security/bank-direction-guard-regression.py  (disposable local server under /tmp only)."""
import os, pathlib, subprocess, uuid
host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'): raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
base = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'), '-U', 'nobody', '-v', 'ON_ERROR_STOP=1', '-At']
db = 'dirguard_' + uuid.uuid4().hex[:8]
subprocess.run(base + ['-d', 'postgres', '-c', f'CREATE DATABASE {db}'], check=True, capture_output=True)
root = pathlib.Path(__file__).resolve().parent
n = 0
def sql(text, fail=None):
    r = subprocess.run(base + ['-d', db, '-c', text], capture_output=True, text=True)
    if fail is None:
        if r.returncode: raise AssertionError(r.stderr)
    else:
        assert r.returncode and fail in r.stderr, (text, r.stderr)
    return r.stdout.strip()
def ok(name):
    global n; n += 1; print('PASS', name)
try:
    for role in ('anon', 'authenticated', 'service_role'):
        sql(f"DO $$ BEGIN CREATE ROLE {role}; EXCEPTION WHEN duplicate_object THEN NULL; END $$")
    sql("""
    CREATE TABLE public.tenants(id uuid PRIMARY KEY,code text,zoho_source_system text,is_active boolean);
    CREATE TABLE public.bank_accounts(id uuid PRIMARY KEY,tenant_id uuid,company_id text,currency text,iban text,active boolean);
    CREATE TABLE public.bank_transactions(id uuid PRIMARY KEY,bank_account_id uuid,tenant_id uuid,company_id text,amount numeric,currency text,transaction_type text,status text DEFAULT 'offen',is_return_debit boolean DEFAULT false,is_duplicate boolean DEFAULT false);
    CREATE TABLE public.zoho_invoices(id uuid PRIMARY KEY,tenant_id uuid,currency text,invoice_number text,balance numeric);
    CREATE TABLE public.zoho_recurring_invoices(LIKE public.zoho_invoices INCLUDING ALL);
    CREATE TABLE public.orders(id uuid PRIMARY KEY,source_system text);
    CREATE TABLE public.bank_transaction_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid NOT NULL,invoice_id text,invoice_number text,customer_id uuid,order_id uuid,allocation_type text NOT NULL,allocated_amount numeric NOT NULL,currency text NOT NULL DEFAULT 'EUR',reversal_of uuid,note text);
    """)
    sql((root / 'bank-direction-guard-functions.sql').read_text())
    DE, AT, X = (str(uuid.uuid4()) for _ in range(3))
    accDE, accNone = str(uuid.uuid4()), str(uuid.uuid4())
    sql(f"""INSERT INTO tenants VALUES ('{DE}','DE','zoho_t1',true),('{AT}','AT','zoho_t2',true),('{X}','OLD','zoho_t3',false);
    INSERT INTO bank_accounts VALUES ('{accDE}','{DE}','{DE}','EUR','DE00TEST',true),('{accNone}',NULL,NULL,'EUR','DE00NONE',true);""")
    def tx(amount, typ='eingang', acc=accDE, tenant=DE, **kw):
        i = str(uuid.uuid4())
        t = 'NULL' if tenant is None else f"'{tenant}'"
        sql(f"INSERT INTO bank_transactions(id,bank_account_id,tenant_id,company_id,amount,currency,transaction_type,is_return_debit,is_duplicate) VALUES ('{i}','{acc}',{t},{t},{amount},'{kw.get('cur','EUR')}','{typ}',{kw.get('rd','false')},{kw.get('dup','false')})")
        return i
    def inv(tenant, num='RE-TEST-1', table='zoho_invoices'):
        i = str(uuid.uuid4()); t = 'NULL' if tenant is None else f"'{tenant}'"
        sql(f"INSERT INTO {table} VALUES ('{i}',{t},'EUR','{num}',500)"); return i
    def order(src):
        i = str(uuid.uuid4()); s = 'NULL' if src is None else f"'{src}'"
        sql(f"INSERT INTO orders VALUES ('{i}',{s})"); return i
    def alloc(t, kind, amount, invoice=None, order_id=None, fail=None, cur='EUR'):
        a = 'NULL' if invoice is None else f"'{invoice}'"; o = 'NULL' if order_id is None else f"'{order_id}'"
        return sql(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,order_id,allocation_type,allocated_amount,currency) VALUES ('{t}',{a},{o},'{kind}',{amount},'{cur}') RETURNING id", fail)
    iDE, iAT, iNull = inv(DE), inv(AT), inv(None)
    out = tx(-120, 'ausgang')
    for kind in ('rechnung', 'anzahlung', 'guthaben', 'invoice'):
        alloc(out, kind, 120, iDE if kind in ('rechnung', 'invoice') else None, fail='Nur ein belegter Zahlungseingang')
    ok('normal outgoing payment cannot become a customer payment (rechnung/invoice/anzahlung/guthaben)')
    alloc(out, 'rechnung', -120, iDE, fail='positiven Betrag'); alloc(out, 'guthaben', 0, fail='positiven Betrag')
    ok('negative or zero customer-payment amount refused')
    for kind in ('sonstige_ausgabe', 'lieferant', 'bankgebuehr', 'erstattung', 'lohn', 'steuer', 'leasing', 'intern'):
        alloc(tx(-50, 'ausgang'), kind, 50)
    ok('explicit outgoing booking types remain possible on outgoing lines')
    alloc(tx(0), 'rechnung', 1, iDE, fail='Nur ein belegter'); alloc(tx("'NaN'"), 'rechnung', 1, iDE, fail='Nur ein belegter')
    alloc(tx(100), 'rechnung', "'NaN'", iDE, fail='positiven Betrag')
    ok('zero and NaN amounts refused')
    alloc(tx(100, 'ausgang'), 'rechnung', 100, iDE, fail='Nur ein belegter'); alloc(tx(100, ''), 'guthaben', 100, fail='Nur ein belegter')
    ok('contradictory or missing transaction type refused')
    alloc(tx(100, rd='true'), 'anzahlung', 100, fail='Nur ein belegter'); alloc(tx(100, dup='true'), 'guthaben', 100, fail='Nur ein belegter')
    alloc(tx(100, cur='USD'), 'guthaben', 100, cur='USD', fail='Nur ein belegter')
    ok('return debit, duplicate and foreign currency refused')
    p = tx(500)
    a1 = alloc(p, 'rechnung', 200, iDE).split()[0]
    ok('legitimate partial payment on the proven company accepted')
    alloc(p, 'guthaben', 301, fail='übersteigt'); alloc(p, 'guthaben', 300)
    ok('remaining credit capped by the bank amount')
    alloc(tx(100), 'rechnung', 100, iAT, fail='Einzelprüfung'); alloc(tx(100), 'rechnung', 100, iNull, fail='Einzelprüfung')
    alloc(tx(100), 'anzahlung', 100, iNull, fail='Einzelprüfung'); alloc(tx(100), 'rechnung', 100, str(uuid.uuid4()), fail='Einzelprüfung')
    ok('foreign, missing and unknown invoice company refused, also when booked as deposit')
    same = inv(AT, 'RE-TEST-1'); alloc(tx(100), 'rechnung', 100, same, fail='Einzelprüfung'); alloc(tx(100), 'rechnung', 100, iDE)
    ok('same invoice number in two companies: only the account company is bookable')
    alloc(tx(100, acc=accNone, tenant=None), 'guthaben', 100, fail='nicht eindeutig belegt'); alloc(tx(100, tenant=AT), 'guthaben', 100, fail='nicht eindeutig belegt')
    ok('account without proven company or line of another company refused')
    alloc(tx(100), 'anzahlung', 100, order_id=order('zoho_t1')); alloc(tx(100), 'anzahlung', 100, order_id=order('internal'))
    ok('order with exact company link and AlixWork-created order (DE rule) accepted')
    for src in ('zoho_t2', 'zoho_unknown', 'zoho_t3', None, ' '):
        alloc(tx(100), 'anzahlung', 100, order_id=order(src), fail='Auftrag gehört nicht')
    alloc(tx(100), 'anzahlung', 100, order_id=str(uuid.uuid4()), fail='Auftrag gehört nicht')
    ok('order of another, unknown, inactive or missing company refused')
    sql(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount,reversal_of) VALUES ('{p}','{iDE}','gegenbuchung',-200,'{a1}'),('{p}','{iDE}','ruecklastschrift',-10,NULL),('{p}','{iDE}','gegenbuchung',10,NULL)")
    ok('existing reversal, return-debit and counter-booking types untouched')
    legacy = tx(-80, 'ausgang')
    sql("ALTER TABLE bank_transaction_allocations DISABLE TRIGGER a1_bank_alloc_customer_payment")
    sql(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount) VALUES ('{legacy}','{iDE}','rechnung',80)")
    sql("ALTER TABLE bank_transaction_allocations ENABLE TRIGGER a1_bank_alloc_customer_payment")
    sql(f"UPDATE bank_transaction_allocations SET note='synthetic evidence' WHERE bank_transaction_id='{legacy}'")
    sql(f"UPDATE bank_transaction_allocations SET allocated_amount=81 WHERE bank_transaction_id='{legacy}'", 'Nur ein belegter')
    sql(f"UPDATE bank_transaction_allocations SET allocation_type='rechnung' WHERE bank_transaction_id='{out}' OR allocation_type='sonstige_ausgabe'", 'Nur ein belegter')
    ok('legacy rows keep metadata edits; amount change or reclassification into a payment refused')
    stale = tx(100)
    sql(f"UPDATE bank_transactions SET amount=-100, transaction_type='ausgang' WHERE id='{stale}'")
    alloc(stale, 'rechnung', 100, iDE, fail='Nur ein belegter')
    ok('direct database write with a stale positive browser copy refused')
    assert sql("SELECT has_function_privilege('authenticated','public.bank_order_tenant(uuid)','EXECUTE')") == 'f'
    ok('helper not callable by browser roles')
    print(f'{n} scenarios passed; isolated database only, no production writes')
finally:
    subprocess.run(base + ['-d', 'postgres', '-c', f'DROP DATABASE IF EXISTS {db} WITH (FORCE)'], capture_output=True)
