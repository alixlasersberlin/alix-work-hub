-- Synthetic tables only; column subset of the live schema the correction chain touches.
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE TABLE public.app_settings(key text PRIMARY KEY,value text);
CREATE TABLE public.audit_logs(id uuid DEFAULT gen_random_uuid(),user_id uuid,action text NOT NULL,module text NOT NULL,record_id text,details jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE public.bank_accounts(id uuid PRIMARY KEY,tenant_id uuid,company_id text,currency text,iban text,active boolean);
CREATE TABLE public.bank_transactions(id uuid PRIMARY KEY,bank_account_id uuid,tenant_id uuid,company_id text,amount numeric,currency text,status text,is_return_debit boolean DEFAULT false,is_duplicate boolean DEFAULT false,booking_date date);
CREATE TABLE public.zoho_invoices(id uuid PRIMARY KEY,source_system text,zoho_invoice_id text,tenant_id uuid,currency text,total numeric,balance numeric,status text,payment_status text,last_payment_date date,due_date date,invoice_number text);
CREATE TABLE public.zoho_recurring_invoices(LIKE public.zoho_invoices INCLUDING ALL);
CREATE TABLE public.bank_return_debits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),confirmed_at timestamptz,status text,currency text);
CREATE TABLE public.bank_return_debit_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),return_debit_id uuid,invoice_id text,allocated_amount numeric);
CREATE TABLE public.bank_transaction_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bank_transaction_id uuid NOT NULL,invoice_id text,invoice_number text,customer_id uuid,supplier_id uuid,order_id uuid,allocation_type text NOT NULL DEFAULT 'rechnung',allocated_amount numeric NOT NULL,currency text NOT NULL DEFAULT 'EUR',reversal_of uuid,note text,created_by uuid,created_at timestamptz NOT NULL DEFAULT now());
