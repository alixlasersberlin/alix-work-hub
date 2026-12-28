"""Actual FIBU RPCs and migration SQL; synthetic rows in a disposable local database only."""
import os, pathlib, subprocess, uuid, json, concurrent.futures
root=pathlib.Path(__file__).resolve().parents[2]
host=os.environ.get('BANK_GUARD_TEST_HOST','/tmp/bank-guard/socket')
if not host.startswith('/tmp/'): raise SystemExit('Only an isolated local socket is allowed')
db='finance_test_'+uuid.uuid4().hex
base=['psql','-X','-h',host,'-p','55439','-U','nobody','-v','ON_ERROR_STOP=1','-At']
def query(q, expected=None, database=None):
 r=subprocess.run(base+['-d',database or db,'-c',q],capture_output=True,text=True)
 if expected is None: assert r.returncode==0,r.stderr
 else: assert r.returncode!=0 and expected in r.stderr,r.stderr
 return r.stdout.strip()
def load(p): query(pathlib.Path(p).read_text())
query('CREATE DATABASE '+db,database='postgres')
checks=0
def passed(name):
 global checks
 checks+=1;print('PASS',name)
u=str(uuid.uuid4());tenant=str(uuid.uuid4());foreign=str(uuid.uuid4());account=str(uuid.uuid4())
prefix=f"SET test.actor='{u}';SET test.role='finance';SET test.tenant='{tenant}';"
def new_invoice(amount=100,currency='EUR',scope=tenant):
 i=str(uuid.uuid4());query(f"INSERT INTO zoho_invoices(id,tenant_id,currency,status,balance,total,invoice_number) VALUES('{i}','{scope}','{currency}','sent',{amount},{amount},'SYN-{i}')");return i
def new_tx(amount=100,scope=tenant,currency='EUR',acc=account,company='synthetic-company'):
 t=str(uuid.uuid4());query(f"INSERT INTO bank_transactions(id,bank_account_id,tenant_id,company_id,amount,currency,booking_date) VALUES('{t}','{acc}','{scope}','{company}',{amount},'{currency}',current_date)");return t
def book(t,items,expected=None,over='klaeren'):
 j=json.dumps([{'invoice_id':i,'amount':a} for i,a in items]);return query(prefix+f"SELECT fibu_light_bank_confirm('{t}','{j}'::jsonb,'{over}','synthetic')",expected)
try:
 load(root/'scripts/security/finance-safety-fixtures.sql');load(root/'scripts/security/finance-payment-baseline.sql')
 query("INSERT INTO bank_return_debits(status,customer_fee,charge_customer) VALUES('bestaetigt',45,true)")
 query("INSERT INTO zoho_invoices(id,zoho_invoice_id,currency,total,balance) VALUES(gen_random_uuid(),'rd-fee-historical','EUR',45,45)")
 candidates=[p for p in sorted((root/'supabase/migrations').glob('*.sql')) if 'FUNCTION public.bank_financial_data_held()' in p.read_text()]
 load(candidates[0] if candidates else '/tmp/finance-safety.sql')
 extensions=[p for p in sorted((root/'supabase/migrations').glob('*.sql')) if 'finance-safety-regression-extension' in p.read_text()]
 load(extensions[-1] if extensions else '/tmp/finance-safety-extension.sql')
 ls=[p for p in sorted((root/"supabase/migrations").glob("*.sql")) if "finance-safety-regression-legacy-fee" in p.read_text()]
 load(ls[-1] if ls else "/tmp/finance-legacy-fee.sql")
 full=[p for p in sorted((root/"supabase/migrations").glob("*.sql")) if "finance-safety-full-definitions" in p.read_text()]
 load(full[-1] if full else "/tmp/full-finance-functions.sql")
 # Later refinement of the bank-data hold (complete statements only) replaces the first definition.
 for p in [p for p in sorted((root/'supabase/migrations').glob('*.sql')) if 'bank-scope-first-assignment' in p.read_text()]: load(p)
 # Actual duplicate guard and its trigger, not a Python reimplementation.
 ds=[p for p in sorted((root/'supabase/migrations').glob('*.sql')) if 'FUNCTION public.bank_allocation_duplicate_guard()' in p.read_text()]
 for p in ds: load(p)
 query(f"INSERT INTO user_profiles VALUES('{u}',true,'active'); INSERT INTO tenants VALUES('{tenant}','Synthetic Legal Company',true);INSERT INTO bank_accounts VALUES('{account}','{tenant}','synthetic-company','EUR','SYNTHETIC-NOT-A-REAL-IBAN',true); INSERT INTO bank_imports VALUES(gen_random_uuid(),'{account}','{tenant}','synthetic-company','verarbeitet',current_date,now())")
 i=new_invoice();t=new_tx();book(t,[(i,100)])
 assert query(f"SELECT balance FROM zoho_invoices WHERE id='{i}'")=='0.00';passed('full payment through actual FIBU RPC')
 book(t,[(i,100)],'bereits zugeordnet');passed('duplicate confirmation rejected')
 i=new_invoice(200);t=new_tx(75);book(t,[(i,75)]);assert query(f"SELECT balance FROM zoho_invoices WHERE id='{i}'")=='125.00';passed('partial payment stays open')
 i=new_invoice();t=new_tx(120);book(t,[(i,100)]);assert query(f"SELECT amount FROM op_light_bank_credits WHERE transaction_id='{t}'")=='20.00';passed('excess remains in existing clarification credit process')
 i=new_invoice();t=new_tx();book(t,[(i,100)],None);i2=new_invoice();t2=new_tx();book(t2,[(i2,100)]);passed('two genuine equal payments remain distinct')
 for name,i,t,err in [('foreign currency',new_invoice(currency='CHF'),new_tx(),'Fremde'),('foreign company',new_invoice(scope=foreign),new_tx(),'Fremde'),('wrong bank company',new_invoice(),new_tx(company='wrong'),'Bankkonto'),('unknown bank account',new_invoice(),new_tx(acc=str(uuid.uuid4())),'Bankkonto'),('invalid invoice',str(uuid.uuid4()),new_tx(),'Fremde')]:
  book(t,[(i,100)],err);assert query(f"SELECT count(*) FROM bank_transaction_allocations WHERE bank_transaction_id='{t}'")=='0';passed(name+' rejected atomically')
 i=new_invoice();t=new_tx(200);book(t,[(i,100),(str(uuid.uuid4()),100)],'Fremde');assert query(f"SELECT balance FROM zoho_invoices WHERE id='{i}'")=='100';passed('invalid split rolls back all writes')
 i=new_invoice();j=json.dumps({'evidence':'synthetic proof','request_id':str(uuid.uuid4()),'currency':'CHF'});query(prefix+f"SELECT fibu_light_book_payment('{i}',10,current_date,'Bank',NULL,'{j}',false)",'Währung');passed('direct manual RPC rejects foreign currency')
 query(f"SET test.actor='{u}';SET test.role='readonly';SELECT fibu_light_bank_confirm('{new_tx()}','[]')",'Berechtigung');passed('role gate on actual RPC')
 i=new_invoice();t=new_tx();query(prefix.replace(tenant,foreign)+f"SELECT fibu_light_bank_confirm('{t}','{json.dumps([{'invoice_id':i,'amount':100}])}')",'Bankkonto');passed('caller tenant gate on actual RPC')
 t=new_tx();i=new_invoice()
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
  fs=[pool.submit(book,t,[(i,100)]) for _ in range(2)];results=[]
  for f in fs:
   try:f.result();results.append(True)
   except AssertionError as e:assert 'bereits zugeordnet' in str(e);results.append(False)
 assert sorted(results)==[False,True];assert query(f"SELECT count(*) FROM bank_transaction_allocations WHERE bank_transaction_id='{t}'")=='1';passed('concurrent actual RPC: one payment, one rejection')
 query("INSERT INTO zoho_invoices(id,zoho_invoice_id,currency,total) VALUES(gen_random_uuid(),'rd-fee-future','EUR',42)",'Vertrags-/Rechts-');assert query("SELECT total FROM zoho_invoices WHERE zoho_invoice_id='rd-fee-historical'")=='45';passed('future fee review hold preserves historical 45 EUR')
 query("UPDATE bank_return_debits SET status='mahnprozess' WHERE customer_fee=45");passed('historical fee unchanged during existing status progression')
 query("UPDATE zoho_invoices SET total=42 WHERE zoho_invoice_id='rd-fee-historical'",'Historischer');passed('historical fee total cannot be rewritten')
 query("INSERT INTO bank_return_debits(status,customer_fee,charge_customer) VALUES('bestaetigt',42,true)",'Vertrags-/Rechtsfreigabe');query("INSERT INTO bank_return_debits(status,customer_fee,charge_customer) VALUES('bestaetigt',0,false)");passed('direct fee charge blocked; fee-free return confirmation allowed')
 i=new_invoice();t=new_tx();book(t,[(i,100)]);i2=new_invoice();query(f"INSERT INTO bank_transaction_allocations(bank_transaction_id,invoice_id,allocated_amount,allocation_type,currency) VALUES('{t}','{i2}',100,'rechnung','EUR')",'übersteigt');passed('direct allocation cannot overspend a bank transaction')
 # Invalid fixture rows from negative tests deliberately cause a global clarification hold.
 assert query('SELECT bank_financial_data_held()')=='t';passed('unassigned or conflicting transactions hold dunning')
 query("DELETE FROM bank_transactions WHERE id NOT IN (SELECT bank_transaction_id FROM bank_transaction_allocations)")
 assert query('SELECT bank_financial_data_held()')=='f';passed('fully identified fresh synthetic bank data permits preflight')
 query('UPDATE bank_imports SET period_to=current_date-11');assert query('SELECT bank_financial_data_held()')=='t';passed('stale feed holds dunning server-side')
 query('UPDATE bank_imports SET period_to=current_date+1');assert query('SELECT bank_financial_data_held()')=='t';passed('future statement cannot authorize dunning')
 query('UPDATE bank_imports SET period_to=current_date;UPDATE bank_accounts SET company_id=NULL');assert query('SELECT bank_financial_data_held()')=='t';passed('missing legal account identity holds dunning')
 # Existing per-account import key, copied verbatim from the verified live index.
 query('ALTER TABLE bank_transactions ADD COLUMN duplicate_hash text; CREATE UNIQUE INDEX uq_bank_tx_hash ON bank_transactions(bank_account_id,duplicate_hash) WHERE duplicate_hash IS NOT NULL AND is_duplicate=false')
 query(f"INSERT INTO bank_transactions(id,bank_account_id,duplicate_hash) VALUES(gen_random_uuid(),'{account}','synthetic-file')")
 query(f"INSERT INTO bank_transactions(id,bank_account_id,duplicate_hash) VALUES(gen_random_uuid(),'{account}','synthetic-file')",'uq_bank_tx_hash');query("INSERT INTO bank_transactions(id,bank_account_id,duplicate_hash) VALUES(gen_random_uuid(),gen_random_uuid(),'synthetic-file')");passed('same-account duplicate import blocked; different account allowed')
 print(f'{checks} integration scenarios passed; no production rows or sends')
finally: query('DROP DATABASE '+db,database='postgres')
