CREATE OR REPLACE FUNCTION public.bank_allocation_duplicate_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE existing_net numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.bank_transaction_id IS NOT DISTINCT FROM OLD.bank_transaction_id
       AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id
       AND NEW.allocated_amount IS NOT DISTINCT FROM OLD.allocated_amount
       AND NEW.allocation_type IS NOT DISTINCT FROM OLD.allocation_type THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.invoice_id IS NULL OR NEW.allocated_amount <= 0
     OR NEW.allocation_type IS NULL OR NEW.allocation_type NOT IN ('rechnung', 'invoice') THEN
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation') = 'repeatable read' THEN
    RAISE EXCEPTION 'Rechnungszuordnungen benötigen READ COMMITTED oder SERIALIZABLE.' USING ERRCODE = '25000';
  END IF;
  PERFORM id FROM public.bank_transactions WHERE id = NEW.bank_transaction_id FOR UPDATE;
  SELECT coalesce(sum(a.allocated_amount), 0) INTO existing_net
  FROM public.bank_transaction_allocations a
  WHERE a.bank_transaction_id = NEW.bank_transaction_id
    AND a.invoice_id = NEW.invoice_id
    AND a.id IS DISTINCT FROM NEW.id;
  IF existing_net > 0 THEN
    RAISE EXCEPTION 'Diese Bankbuchung ist der Rechnung bereits zugeordnet; zuerst Gegenbuchung prüfen.'
      USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.bank_allocation_duplicate_guard() FROM PUBLIC, anon, authenticated;