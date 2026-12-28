-- Same trigger wiring as live (verified 2026-12-28).
CREATE TRIGGER bank_alloc_amount_guard BEFORE INSERT OR UPDATE ON public.bank_transaction_allocations FOR EACH ROW EXECUTE FUNCTION bank_allocation_amount_guard();
CREATE TRIGGER bank_alloc_no_duplicate BEFORE INSERT OR UPDATE ON public.bank_transaction_allocations FOR EACH ROW EXECUTE FUNCTION bank_allocation_duplicate_guard();
CREATE TRIGGER bank_alloc_scope_guard BEFORE INSERT OR UPDATE ON public.bank_transaction_allocations FOR EACH ROW EXECUTE FUNCTION bank_payment_scope_guard();
CREATE TRIGGER trg_gobd_alloc_audit AFTER INSERT OR DELETE OR UPDATE ON public.bank_transaction_allocations FOR EACH ROW EXECUTE FUNCTION gobd_payment_alloc_audit();
CREATE TRIGGER zz_bank_alloc_invoice_balance AFTER INSERT OR DELETE OR UPDATE ON public.bank_transaction_allocations FOR EACH ROW EXECUTE FUNCTION bank_invoice_refresh_allocated_balance();
CREATE TRIGGER zz_bank_invoice_booked_balance BEFORE INSERT OR UPDATE ON public.zoho_invoices FOR EACH ROW EXECUTE FUNCTION bank_invoice_preserve_booked_balance();
CREATE TRIGGER zz_bank_recurring_booked_balance BEFORE INSERT OR UPDATE ON public.zoho_recurring_invoices FOR EACH ROW EXECUTE FUNCTION bank_invoice_preserve_booked_balance();
