CREATE OR REPLACE FUNCTION public.bank_import_review_hold_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.bank_transactions t
      JOIN public.bank_imports i ON i.id = t.bank_import_id
     WHERE t.id = NEW.bank_transaction_id
       AND i.status = 'pruefung_erforderlich'
  ) THEN
    RAISE EXCEPTION 'Kontoauszug ist noch in Prüfung: keine Zahlungsbuchung, kein Rücklastschrift-Fall und keine Mahnung für diese Bankzeile.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.bank_import_review_hold_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS a0_bank_import_review_hold ON public.bank_transaction_allocations;
CREATE TRIGGER a0_bank_import_review_hold
  BEFORE INSERT OR UPDATE ON public.bank_transaction_allocations
  FOR EACH ROW EXECUTE FUNCTION public.bank_import_review_hold_guard();

DROP TRIGGER IF EXISTS a0_bank_import_review_hold ON public.bank_return_debits;
CREATE TRIGGER a0_bank_import_review_hold
  BEFORE INSERT OR UPDATE ON public.bank_return_debits
  FOR EACH ROW EXECUTE FUNCTION public.bank_import_review_hold_guard();