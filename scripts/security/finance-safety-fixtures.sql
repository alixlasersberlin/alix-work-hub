CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
CREATE FUNCTION public.can_use_fibu_light() RETURNS boolean LANGUAGE sql AS $$SELECT current_setting('test.role',true)='finance'$$;
CREATE FUNCTION public.tenant_scope_id_ok(t uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT t::text=current_setting('test.tenant',true) $$;
CREATE TABLE public.tenants(id uuid PRIMARY KEY,legal_name text,is_active boolean);
CREATE TABLE public.bank_accounts(id uuid PRIMARY KEY,tenant_id uuid,company_id text,currency text,iban text,active boolean);
CREATE TABLE public.bank_imports(id uuid PRIMARY KEY,bank_account_id uuid,tenant_id uuid,company_id text,status text,period_to date,imported_at timestamptz);
CREATE TABLE public.bank_transactions(id uuid PRIMARY KEY,bank_account_id uuid,tenant_id uuid,company_id text,amount numeric,currency text,is_duplicate boolean DEFAULT false,is_return_debit boolean DEFAULT false,value_date date,booking_date date,purpose text,end_to_end_reference text,bank_reference text,status text,matched_invoice_id text,matching_score integer,updated_at timestamptz);
CREATE TABLE public.zoho_invoices(id uuid PRIMARY KEY,tenant_id uuid,currency text,status text,balance numeric,total numeric,customer_id text,customer_name text,legal_invoice_number text,invoice_number text,zoho_invoice_id text,payment_status text,last_payment_date date,updated_at timestamptz,accounting_region text);
CREATE TABLE public.zoho_recurring_invoices(LIKE public.zoho_invoices INCLUDING ALL);
CREATE TABLE public.bank_transaction_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid,invoice_id text,invoice_number text,allocation_type text,allocated_amount numeric,currency text,note text,created_by uuid,reversal_of uuid);
CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,is_active boolean,account_status text);
CREATE TABLE public.audit_logs(id uuid DEFAULT gen_random_uuid(),user_id uuid,action text,details jsonb,created_at timestamptz DEFAULT now());
CREATE FUNCTION public.log_audit_event(a text,m text,r text,d jsonb,b text,c text) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.audit_logs(user_id,action,details) VALUES(auth.uid(),a,d) $$;
CREATE TABLE public.finance_transactions(id uuid DEFAULT gen_random_uuid(),amount numeric,currency text,booking_date date,reference text,transaction_type text,notes text,tenant_id uuid,accounting_region text);
CREATE TABLE public.op_light_bank_audit(transaction_id uuid,action text,invoice_id uuid,invoice_number text,customer_name text,bank_amount numeric,booked_amount numeric,prev_balance numeric,new_balance numeric,matching_score integer,matching_reasons jsonb,source text,result text,note text);
CREATE TABLE public.op_light_bank_credits(transaction_id uuid,customer_id text,customer_name text,amount numeric,currency text,note text,status text);

CREATE TABLE public.bank_return_debits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),status text,customer_fee numeric,charge_customer boolean);
