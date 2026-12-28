-- Synthetic tables only; column subset of the live schema that the account-holder assignment touches.
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
CREATE TABLE public.audit_logs(id uuid DEFAULT gen_random_uuid(),user_id uuid,action text NOT NULL,module text NOT NULL,record_id text,details jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE public.tenants(id uuid PRIMARY KEY,code text,zoho_source_system text,legal_name text,is_active boolean);
CREATE TABLE public.bank_accounts(id uuid PRIMARY KEY,tenant_id uuid,company_id text,currency text,iban text,active boolean,updated_at timestamptz DEFAULT now(),automatic_booking_enabled boolean DEFAULT false);
CREATE TABLE public.bank_imports(id uuid PRIMARY KEY,bank_account_id uuid,tenant_id uuid,company_id text,file_name text,file_format text,status text,period_to date,imported_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE TABLE public.bank_transactions(id uuid PRIMARY KEY,bank_account_id uuid,bank_import_id uuid,tenant_id uuid,company_id text,amount numeric,currency text,status text,is_return_debit boolean DEFAULT false,is_duplicate boolean DEFAULT false,booking_date date,raw_data jsonb DEFAULT '{}',updated_at timestamptz DEFAULT now());
CREATE TABLE public.bank_audit_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,company_id text,bank_transaction_id uuid,bank_import_id uuid,action text NOT NULL,old_value jsonb,new_value jsonb,user_id uuid,user_email text,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.zoho_invoices(id uuid PRIMARY KEY,source_system text,zoho_invoice_id text,tenant_id uuid,currency text,total numeric,balance numeric,status text,payment_status text,last_payment_date date,due_date date,invoice_number text,touched integer NOT NULL DEFAULT 0);
CREATE TABLE public.zoho_recurring_invoices(LIKE public.zoho_invoices INCLUDING ALL);
CREATE TABLE public.bank_return_debits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),confirmed_at timestamptz,status text,currency text);
CREATE TABLE public.bank_return_debit_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),return_debit_id uuid,invoice_id text,allocated_amount numeric);
CREATE TABLE public.bank_transaction_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid NOT NULL,invoice_id text,invoice_number text,customer_id uuid,supplier_id uuid,order_id uuid,allocation_type text NOT NULL DEFAULT 'rechnung',allocated_amount numeric NOT NULL,currency text NOT NULL DEFAULT 'EUR',reversal_of uuid,note text,created_by uuid,created_at timestamptz NOT NULL DEFAULT now());
-- Counts every invoice row update, so a test can prove that an invoice was not touched at all.
CREATE FUNCTION public.test_count_touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.touched:=OLD.touched+1; RETURN NEW; END $$;
CREATE TRIGGER aa_touch BEFORE UPDATE ON public.zoho_invoices FOR EACH ROW EXECUTE FUNCTION test_count_touch();
CREATE TRIGGER aa_touch BEFORE UPDATE ON public.zoho_recurring_invoices FOR EACH ROW EXECUTE FUNCTION test_count_touch();
