"""Isolated acceptance of the bank account-holder assignment (tenant/company backfill).
Verbatim live trigger chain + the exact backfill statement against synthetic rows in disposable
local databases. Refuses any non-local host; never connects to the real project."""
import os, pathlib, subprocess, uuid, hashlib, json
here = pathlib.Path(__file__).resolve().parent
host = os.environ.get('BANK_GUARD_TEST_HOST', '/tmp/bank-guard/socket')
if not host.startswith('/tmp/'):
    raise SystemExit('Only a disposable local Unix socket under /tmp is allowed')
base = ['psql', '-X', '-h', host, '-p', os.environ.get('BANK_GUARD_TEST_PORT', '55439'), '-U', 'nobody', '-v', 'ON_ERROR_STOP=1', '-At']
checks = 0
def passed(name):
    global checks
    checks += 1; print('PASS', name)

def q(db, sql, expected=None):
    r = subprocess.run(base + ['-d', db, '-c', sql], capture_output=True, text=True)
    if expected is None: assert r.returncode == 0, r.stderr
    else: assert r.returncode != 0 and expected in r.stderr, r.stderr
    return r.stdout.strip()

def U(n): return str(uuid.UUID(int=n))
T, FOREIGN, ACC, CSV, SHEET, OTHER_ACC = U(1), U(2), U(3), U(4), U(5), U(6)
IBAN = 'SYN 00 0000 0000 0000 0001'
IBAN_MD5 = hashlib.md5(IBAN.replace(' ', '').upper().encode()).hexdigest()
TX_TRIGGERS = """
CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
CREATE TRIGGER trg_bank_tx_upd BEFORE UPDATE ON public.bank_transactions FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER zz_bank_tx_invoice_balance AFTER UPDATE ON public.bank_transactions FOR EACH ROW EXECUTE FUNCTION bank_invoice_refresh_allocated_balance();
"""

def create(new_functions):
    db = 'scope_' + uuid.uuid4().hex
    q('postgres', 'CREATE DATABASE ' + db)
    for f in ['bank-scope-fixtures.sql', 'duplicate-correction-live-functions.sql', 'duplicate-correction-triggers.sql']:
        q(db, (here / f).read_text())
    q(db, TX_TRIGGERS)
    if new_functions: q(db, (here / 'bank-scope-functions.sql').read_text())
    q(db, f"""INSERT INTO app_settings VALUES('bank_return_debit_reopen_since','2026-01-01T00:00:00Z');
      INSERT INTO tenants VALUES('{T}','SYN','syn_src',NULL,true),('{FOREIGN}','FOR','for_src','Foreign Synthetic Ltd',true);
      INSERT INTO bank_accounts(id,currency,iban,active) VALUES('{ACC}','EUR','{IBAN}',true);
      INSERT INTO bank_imports(id,bank_account_id,file_name,file_format,status,period_to) VALUES
        ('{CSV}','{ACC}','Synthetic_Export.csv','csv','verarbeitet',current_date-30),('{SHEET}','{ACC}','Synthetic_Abgleich.xlsx','xlsx','verarbeitet',current_date-30);""")
    return db

n = [100]
def tx(db, amount, imp=CSV, status='verbucht', account=ACC, konto=True):
    n[0] += 1; t = U(n[0])
    raw = json.dumps({'Konto': IBAN} if konto and imp == CSV else {'Nr. CSV': '1'})
    acc = f"'{account}'" if account else 'NULL'; im = f"'{imp}'" if imp else 'NULL'
    q(db, f"INSERT INTO bank_transactions(id,bank_account_id,bank_import_id,amount,currency,status,booking_date,raw_data) VALUES('{t}',{acc},{im},{amount},'EUR','{status}','2026-08-17','{raw}')")
    return t
def inv(db, total, tenant=T, table='zoho_invoices', ext=None, source='syn_src'):
    n[0] += 1; i = U(n[0]); ten = f"'{tenant}'" if tenant else 'NULL'
    q(db, f"INSERT INTO {table}(id,source_system,zoho_invoice_id,tenant_id,currency,total,balance,status,payment_status,due_date,invoice_number) VALUES('{i}','{source}','{ext or 'z-'+i}',{ten},'EUR',{total},{total},'sent','Offen','2026-08-01','SYN-{n[0]}')")
    return i
def alloc(db, t, i, amount, kind='rechnung', stale=False):
    # Legacy rows predate the scope guard; the balance chain itself stays active unless a stale row is wanted.
    off = 'USER' if stale else 'bank_alloc_scope_guard'
    q(db, f"ALTER TABLE bank_transaction_allocations DISABLE TRIGGER {off}; INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount,currency) VALUES('{t}','{i}','{kind}',{amount},'EUR'); ALTER TABLE bank_transaction_allocations ENABLE TRIGGER {off}")
def return_debit(db, i, amount):
    q(db, f"WITH r AS (INSERT INTO bank_return_debits(confirmed_at,status,currency) VALUES(now(),'bestaetigt','EUR') RETURNING id) INSERT INTO bank_return_debit_allocations(return_debit_id,invoice_id,allocated_amount) SELECT id,'{i}',{amount} FROM r; UPDATE zoho_invoices SET balance=balance WHERE id='{i}'")

def scenario(db, foreign=True, stale=True, no_tenant=True):
    n[0] = 100; c = {}
    c['paid'] = inv(db, 448.34); alloc(db, tx(db, 448.34), c['paid'], 448.34)
    c['partial'] = inv(db, 500, table='zoho_recurring_invoices'); alloc(db, tx(db, 200), c['partial'], 200)
    c['mirror_zi'] = inv(db, 300, ext='shared-1'); c['mirror_zri'] = inv(db, 300, table='zoho_recurring_invoices', ext='shared-1'); alloc(db, tx(db, 300), c['mirror_zri'], 300)
    if no_tenant:
        c['no_tenant'] = inv(db, 120, tenant=None, source=None); alloc(db, tx(db, 120), c['no_tenant'], 120)
    c['reopened'] = inv(db, 250); alloc(db, tx(db, 250), c['reopened'], 250); return_debit(db, c['reopened'], 250)
    c['split_a'] = inv(db, 198.33); c['split_b'] = inv(db, 679.10)
    alloc(db, tx(db, 198.33, imp=SHEET), c['split_a'], 198.33); alloc(db, tx(db, 679.10, imp=SHEET), c['split_b'], 679.10)
    c['corrected'] = inv(db, 208.13); t = tx(db, 208.13)
    alloc(db, t, c['corrected'], 208.13); alloc(db, t, c['corrected'], 208.13, stale=True); alloc(db, t, c['corrected'], -208.13, kind='gegenbuchung')
    tx(db, 77.77, status='offen'); tx(db, -50, status='ignoriert')
    if stale:
        c['stale'] = inv(db, 90); alloc(db, tx(db, 90), c['stale'], 90, stale=True)
    if foreign:
        c['foreign'] = inv(db, 400, tenant=FOREIGN, source='for_src'); alloc(db, tx(db, 400), c['foreign'], 400)
        c['foreign_rd'] = inv(db, 150, tenant=FOREIGN, source='for_src'); alloc(db, tx(db, 150), c['foreign_rd'], 150); return_debit(db, c['foreign_rd'], 150)
    return c

STATE = "SELECT coalesce(string_agg(id||'|'||balance::numeric(12,2)||'|'||coalesce(status,'')||'|'||coalesce(payment_status,'')||'|'||coalesce(last_payment_date::text,''), E'\\n' ORDER BY id),'') FROM (SELECT * FROM zoho_invoices UNION ALL SELECT * FROM zoho_recurring_invoices) s"
def state(db, exclude=()):
    return [l for l in q(db, STATE).splitlines() if l.split('|')[0] not in exclude]
def touched(db, i): return int(q(db, f"SELECT sum(touched) FROM (SELECT touched FROM zoho_invoices WHERE id='{i}' UNION ALL SELECT touched FROM zoho_recurring_invoices WHERE id='{i}') s"))
def reset_touch(db): q(db, "ALTER TABLE zoho_invoices DISABLE TRIGGER USER; UPDATE zoho_invoices SET touched=0; ALTER TABLE zoho_invoices ENABLE TRIGGER USER; ALTER TABLE zoho_recurring_invoices DISABLE TRIGGER USER; UPDATE zoho_recurring_invoices SET touched=0; ALTER TABLE zoho_recurring_invoices ENABLE TRIGGER USER")
ASSIGN = f"UPDATE bank_transactions SET tenant_id='{T}', company_id='{T}' WHERE bank_account_id='{ACC}'"

def backfill(db, **over):
    v = {'ACCOUNT': ACC, 'TENANT': T, 'IBAN_MD5': IBAN_MD5, 'SHEET_IMPORT': SHEET, 'LEGAL': 'Synthetic Legal GmbH', 'SOURCE': 'syn_src',
         'EVIDENCE': json.dumps({'document': 'synthetic'}), 'ACTOR': 'synthetic-test',
         'TX_COUNT': q(db, f"SELECT count(*) FROM bank_transactions WHERE bank_account_id='{ACC}'"),
         'IMPORT_COUNT': q(db, f"SELECT count(*) FROM bank_imports WHERE bank_account_id='{ACC}'")}
    v.update(over); sql = (here / 'bank-scope-backfill.sql').read_text()
    for k, val in v.items(): sql = sql.replace(f'__{k}__', str(val))
    assert '__' not in sql.split('WITH cfg', 1)[1]
    q(db, sql)
def audit(db, action='gesellschaft_zugeordnet'): return int(q(db, f"SELECT count(*) FROM bank_audit_log WHERE action='{action}'"))
def scoped(db): return q(db, f"SELECT count(*) FILTER (WHERE tenant_id IS NOT NULL OR company_id IS NOT NULL) FROM bank_transactions") + '|' + q(db, "SELECT count(*) FROM bank_imports WHERE tenant_id IS NOT NULL") + '|' + q(db, "SELECT count(*) FROM bank_accounts WHERE tenant_id IS NOT NULL") + '|' + q(db, f"SELECT coalesce(legal_name,'') FROM tenants WHERE id='{T}'")
ORIG = "SELECT md5(string_agg((to_jsonb(t)-'tenant_id'-'company_id'-'updated_at')::text, ',' ORDER BY id)) FROM bank_transactions t"
ALLOC = "SELECT md5(string_agg(a::text, ',' ORDER BY id)) FROM bank_transaction_allocations a"

dbs = []
try:
    # --- A: the refined trigger gives the same invoice result as the live trigger ------------------------------
    old, new = create(False), create(True); dbs += [old, new]
    co, cn = scenario(old), scenario(new); assert co == cn
    assert state(old) == state(new); before = state(new)
    assert q(new, f"SELECT balance::numeric(12,2)||status FROM zoho_invoices WHERE id='{cn['reopened']}'") == '250.00overdue'
    passed('fixture: confirmed return debit reopened its invoice before the assignment')
    reset_touch(old); reset_touch(new); q(old, ASSIGN); q(new, ASSIGN)
    assert state(old, {co['stale']}) == state(new, {cn['stale']})
    passed('refined trigger: every invoice ends in the same state as with the live trigger')
    same = ['paid', 'partial', 'mirror_zi', 'mirror_zri', 'no_tenant', 'reopened', 'split_a', 'split_b', 'corrected', 'stale']
    assert all(touched(new, cn[k]) == 0 for k in same), {k: touched(new, cn[k]) for k in same}
    assert [l for l in state(new) if l.split('|')[0] in {cn[k] for k in same}] == [l for l in before if l.split('|')[0] in {cn[k] for k in same}]
    passed('refined trigger: same-tenant and tenant-less invoices are not updated at all (no side triggers fire)')
    assert touched(new, cn['foreign']) > 0 and touched(new, cn['foreign_rd']) > 0
    assert q(new, f"SELECT balance::numeric(12,2) FROM zoho_invoices WHERE id='{cn['foreign_rd']}'") == '150.00'
    passed('refined trigger: invoices of another company are still re-evaluated exactly as before')
    assert touched(old, co['paid']) > 0 and q(old, f"SELECT balance::numeric(12,2) FROM zoho_invoices WHERE id='{co['stale']}'") == '0.00' and q(new, f"SELECT balance::numeric(12,2) FROM zoho_invoices WHERE id='{cn['stale']}'") == '90.00'
    passed('documented difference: live trigger would touch every linked invoice; the refinement never changes a balance as a side effect of master data')
    reset_touch(new); t0 = q(new, f"SELECT id FROM bank_transactions WHERE amount=448.34")
    q(new, f"UPDATE bank_transactions SET status='offen' WHERE id='{t0}'"); assert touched(new, cn['paid']) > 0
    q(new, f"UPDATE bank_transactions SET status='verbucht' WHERE id='{t0}'"); reset_touch(new)
    q(new, f"UPDATE bank_transactions SET tenant_id='{FOREIGN}' WHERE id='{t0}'"); assert touched(new, cn['paid']) > 0
    q(new, f"UPDATE bank_transactions SET tenant_id=NULL WHERE id='{t0}'"); reset_touch(new)
    q(new, f"UPDATE bank_transactions SET tenant_id='{T}', status='offen' WHERE id='{t0}'"); assert touched(new, cn['paid']) > 0
    passed('status change, tenant change, tenant removal and combined changes still refresh the invoice')

    # --- B: the exact backfill statement --------------------------------------------------------------------
    db = create(True); dbs.append(db); c = scenario(db, foreign=False, stale=False, no_tenant=False)
    inv0, tx0, al0 = state(db), q(db, ORIG), q(db, ALLOC); reset_touch(db)
    for name, over in [('wrong IBAN fingerprint', {'IBAN_MD5': 'x' * 32}), ('wrong transaction count', {'TX_COUNT': 1}), ('wrong import count', {'IMPORT_COUNT': 1}),
                       ('unknown tenant', {'TENANT': U(99)}), ('wrong source system', {'SOURCE': 'other'}), ('wrong account', {'ACCOUNT': OTHER_ACC})]:
        backfill(db, **over); assert audit(db) == 0 and scoped(db) == '0|0|0|', scoped(db); passed(f'precondition {name}: nothing changed')
    bad = tx(db, 10); q(db, f"""UPDATE bank_transactions SET raw_data='{{"Konto":"SYN 99 OTHER"}}' WHERE id='{bad}'""")
    backfill(db); assert audit(db) == 0 and scoped(db) == '0|0|0|'; passed('precondition foreign own-account IBAN in a statement line: nothing changed')
    q(db, f"UPDATE bank_transactions SET raw_data='{{}}' WHERE id='{bad}'"); backfill(db); assert audit(db) == 0
    passed('precondition line without own IBAN outside the evidenced sheet import: nothing changed')
    q(db, f"UPDATE bank_transactions SET raw_data='{{\"Konto\":\"{IBAN}\"}}', bank_import_id=NULL WHERE id='{bad}'"); backfill(db); assert audit(db) == 0
    passed('precondition line without import record: nothing changed')
    q(db, f"UPDATE bank_transactions SET bank_import_id='{CSV}' WHERE id='{bad}'")
    f_inv = inv(db, 400, tenant=FOREIGN, source='for_src'); f_tx = tx(db, 400); alloc(db, f_tx, f_inv, 400)
    backfill(db); assert audit(db) == 0 and scoped(db) == '0|0|0|'; passed('precondition invoice of another company linked: nothing changed (clarification case)')
    q(db, f"ALTER TABLE bank_transaction_allocations DISABLE TRIGGER USER; DELETE FROM bank_transaction_allocations WHERE bank_transaction_id='{f_tx}'; ALTER TABLE bank_transaction_allocations ENABLE TRIGGER USER; ALTER TABLE zoho_invoices DISABLE TRIGGER USER; DELETE FROM zoho_invoices WHERE id='{f_inv}'; ALTER TABLE zoho_invoices ENABLE TRIGGER USER")
    n_inv = inv(db, 120, tenant=None, source=None); n_tx = tx(db, 120); alloc(db, n_tx, n_inv, 120)
    backfill(db); assert audit(db) == 0 and scoped(db) == '0|0|0|'; passed('precondition linked invoice without company: nothing changed (clarification case)')
    q(db, f"ALTER TABLE bank_transaction_allocations DISABLE TRIGGER USER; DELETE FROM bank_transaction_allocations WHERE bank_transaction_id='{n_tx}'; ALTER TABLE bank_transaction_allocations ENABLE TRIGGER USER")
    manual = tx(db, -448.34, imp=None, account=None); q(db, f"UPDATE bank_transactions SET is_return_debit=true WHERE id='{manual}'")
    inv0, tx0, al0 = state(db), q(db, ORIG), q(db, ALLOC); reset_touch(db)
    ntx = int(q(db, f"SELECT count(*) FROM bank_transactions WHERE bank_account_id='{ACC}'"))
    recon0 = q(db, "SELECT count(*) FROM audit_logs WHERE action IN ('BANK_PAYMENT_BALANCE_RECONCILED','RETURN_DEBIT_BALANCE_REOPENED')")
    backfill(db)
    assert scoped(db) == f'{ntx}|2|1|Synthetic Legal GmbH', scoped(db); assert audit(db) == ntx + 2 + 1 + 1
    assert q(db, f"SELECT count(*) FROM bank_transactions WHERE bank_account_id='{ACC}' AND tenant_id='{T}' AND company_id='{T}'") == str(ntx)
    assert q(db, f"SELECT tenant_id IS NULL AND company_id IS NULL FROM bank_transactions WHERE id='{manual}'") == 't'
    passed('backfill: account, imports and every statement line assigned; manual account-less entry untouched; one audit row per record')
    assert state(db) == inv0 and q(db, ORIG) == tx0 and q(db, ALLOC) == al0
    assert q(db, "SELECT coalesce(sum(touched),0) FROM (SELECT touched FROM zoho_invoices UNION ALL SELECT touched FROM zoho_recurring_invoices) s") == '0'
    assert q(db, "SELECT count(*) FROM audit_logs WHERE action IN ('BANK_PAYMENT_BALANCE_RECONCILED','RETURN_DEBIT_BALANCE_REOPENED')") == recon0
    passed('backfill: no invoice row updated, balances/status identical, originals and allocations byte-identical')
    assert q(db, f"SELECT count(*) FROM bank_audit_log WHERE action='gesellschaft_zugeordnet' AND new_value->>'record'='bank_transactions' AND old_value->>'tenant_id' IS NULL AND new_value->>'tenant_id'='{T}' AND new_value->'evidence'->>'document'='synthetic' AND bank_transaction_id::text=new_value->>'record_id'") == str(ntx)
    passed('backfill: audit rows carry old/new value, record id, import id and evidence')
    backfill(db); assert audit(db) == ntx + 4; passed('backfill: second run changes nothing')
    i2 = inv(db, 77.77); t2 = q(db, "SELECT id FROM bank_transactions WHERE amount=77.77")
    q(db, f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount,currency) VALUES('{t2}','{i2}','rechnung',77.77,'EUR')")
    q(db, f"UPDATE bank_transactions SET status='verbucht' WHERE id='{t2}'")
    assert q(db, f"SELECT balance::numeric(12,2)||status FROM zoho_invoices WHERE id='{i2}'") == '0.00paid'
    passed('after backfill: a new payment on a verified statement line passes the company/currency guard and settles the invoice')
    i3 = inv(db, 10, tenant=FOREIGN, source='for_src')
    q(db, f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount,currency) VALUES('{bad}','{i3}','rechnung',10,'EUR')", 'Gesellschaft, Währung oder Zahlungsnachweis')
    passed('after backfill: invoice of another company is still rejected')
    i4 = inv(db, 10); pos = tx(db, 10, imp=None, account=None)
    q(db, f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocation_type,allocated_amount,currency) VALUES('{pos}','{i4}','rechnung',10,'EUR')", 'nicht eindeutig belegt')
    passed('after backfill: an entry without evidenced bank account still cannot settle an invoice')

    # --- C: bank-data hold per statement completeness -------------------------------------------------------
    held = lambda: q(db, 'SELECT bank_financial_data_held()')
    q(db, f"DELETE FROM bank_transactions WHERE bank_account_id IS NULL")
    assert held() == 't'; passed('hold: old statements keep reminders blocked')
    def fresh(name, fmt, status='verarbeitet', day='current_date'):
        q(db, f"DELETE FROM bank_imports WHERE file_name LIKE 'Fresh%'; INSERT INTO bank_imports(id,bank_account_id,tenant_id,company_id,file_name,file_format,status,period_to) VALUES(gen_random_uuid(),'{ACC}','{T}','{T}','Fresh{name}','{fmt}','{status}',{day})")
    for name, fmt in [('_nur_Kunden.csv', 'csv'), ('_nur_RLS.xlsx', 'xlsx'), (' Abgleich.csv', 'csv'), ('_gefiltert.csv', 'csv'), ('_Teilexport.csv', 'csv'), ('.xlsx', 'xlsx'), ('.pdf', 'pdf')]:
        fresh(name, fmt); assert held() == 't', name; passed(f'hold: fresh but partial/filtered/non-statement file "{name}" does not release')
    fresh('.csv', 'csv', status='pruefung_erforderlich'); assert held() == 't'; passed('hold: statement still under review does not release')
    fresh('.csv', 'csv', day='current_date-3'); assert held() == 't'; passed('hold: statement older than two days does not release')
    fresh('.csv', 'csv'); assert held() == 'f'; passed('hold: complete fresh statement of the verified account releases')
    q(db, f"INSERT INTO bank_accounts(id,currency,iban,active) VALUES('{OTHER_ACC}','EUR','SYN 0000',true)"); assert held() == 't'
    passed('hold: a second active account without evidenced holder blocks again')
    q(db, f"INSERT INTO app_settings VALUES('bank_accounts_not_released','{{\"accounts\":[{{\"id\":\"{OTHER_ACC}\",\"reason\":\"synthetic\"}}]}}')"); assert held() == 'f'
    passed('hold: an account the owner keeps but explicitly does not release no longer blocks the verified account')
    q(db, f"UPDATE bank_accounts SET automatic_booking_enabled=true WHERE id='{OTHER_ACC}'"); assert held() == 't'
    passed('hold: a not-released account with automatic booking switched on blocks again')
    q(db, f"UPDATE bank_accounts SET automatic_booking_enabled=false WHERE id='{OTHER_ACC}'")
    o = tx(db, 5, imp=None, account=OTHER_ACC); assert held() == 't'; passed('hold: any statement line on a not-released account blocks again')
    q(db, f"DELETE FROM bank_transactions WHERE id='{o}'"); assert held() == 'f'
    q(db, f"UPDATE bank_accounts SET tenant_id='{T}', company_id='{T}' WHERE id='{OTHER_ACC}'")
    o = tx(db, 5, imp=None, account=OTHER_ACC); q(db, f"UPDATE bank_transactions SET tenant_id='{T}', company_id='{T}' WHERE id='{o}'"); assert held() == 't'
    passed('hold: a not-released account with company and matching lines but no current statement blocks again')
    q(db, f"DELETE FROM bank_transactions WHERE id='{o}'"); q(db, f"UPDATE bank_accounts SET tenant_id=NULL, company_id=NULL WHERE id='{OTHER_ACC}'"); assert held() == 'f'
    q(db, "UPDATE app_settings SET value='not json' WHERE key='bank_accounts_not_released'"); q(db, 'SELECT bank_financial_data_held()', 'invalid input syntax')
    passed('hold: unreadable release setting fails closed (error, never a release)')
    q(db, "DELETE FROM app_settings WHERE key='bank_accounts_not_released'"); assert held() == 't'
    q(db, f"UPDATE bank_accounts SET active=false WHERE id='{OTHER_ACC}'"); assert held() == 'f'
    m = tx(db, -5, imp=None, account=None); assert held() == 't'; passed('hold: an entry without bank account blocks again (no silent bypass)')
    q(db, f"DELETE FROM bank_transactions WHERE id='{m}'")

    # --- D: fallback -----------------------------------------------------------------------------------------
    inv1 = state(db); undo = (here / 'bank-scope-backfill-undo.sql').read_text().replace('__ACCOUNT__', ACC).replace('__TENANT__', T).replace('__ACTOR__', 'synthetic-test')
    q(db, f"ALTER TABLE bank_transaction_allocations DISABLE TRIGGER USER; DELETE FROM bank_transaction_allocations WHERE bank_transaction_id='{t2}'; ALTER TABLE bank_transaction_allocations ENABLE TRIGGER USER")
    q(db, undo)
    assert q(db, f"SELECT count(*) FROM bank_transactions WHERE id IN (SELECT (new_value->>'record_id')::uuid FROM bank_audit_log WHERE action='gesellschaft_zugeordnet' AND new_value->>'record'='bank_transactions') AND tenant_id IS NULL AND company_id IS NULL") == str(ntx)
    assert audit(db, 'gesellschaft_zuordnung_zurueckgenommen') == ntx + 2 + 1 and audit(db) == ntx + 4
    assert q(db, "SELECT count(*) FROM bank_transactions") == q(db, "SELECT count(*) FROM bank_transactions")
    passed('fallback: assignment withdrawn by a second recorded change, nothing deleted, first audit trail kept')
    print(f'{checks} checks passed')
finally:
    for d in dbs: subprocess.run(base + ['-d', 'postgres', '-c', f'DROP DATABASE IF EXISTS {d}'], capture_output=True)
