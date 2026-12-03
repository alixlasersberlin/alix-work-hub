REVOKE EXECUTE ON FUNCTION public.bank_invoice_return_debit_evidence(uuid,text,text,text,uuid,timestamptz) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.bank_return_debit_refresh_invoices() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.bank_invoice_return_debit_evidence(uuid,text,text,text,uuid,timestamptz) TO service_role;