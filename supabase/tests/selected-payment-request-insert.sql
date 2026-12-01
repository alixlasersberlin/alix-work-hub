-- Regression: all synthetic payment requests are rolled back.
BEGIN;
SET LOCAL request.jwt.claims = '{"sub":"6c2719cb-75f4-4f33-bdb3-7641d0e797e9","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $$
DECLARE stamped uuid; rejected boolean;
BEGIN
  INSERT INTO public.finance_payment_approvals(payee_name, amount, status)
    VALUES ('__SECURITY_TEST_PENDING__', 0.01, 'pending') RETURNING requested_by INTO stamped;
  IF stamped IS DISTINCT FROM '6c2719cb-75f4-4f33-bdb3-7641d0e797e9'::uuid THEN
    RAISE EXCEPTION 'Requester was not stamped from the authenticated identity';
  END IF;
  rejected := false;
  BEGIN
    INSERT INTO public.finance_payment_approvals(payee_name, amount, status, approved_by)
      VALUES ('__SECURITY_TEST_PREAPPROVED__', 0.01, 'approved', '6c2719cb-75f4-4f33-bdb3-7641d0e797e9');
  EXCEPTION WHEN check_violation THEN rejected := true;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'Preapproved payment insert was accepted'; END IF;
  rejected := false;
  BEGIN
    INSERT INTO public.finance_payment_approvals(payee_name, amount, requested_by)
      VALUES ('__SECURITY_TEST_OTHER_REQUESTER__', 0.01, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  EXCEPTION WHEN insufficient_privilege THEN rejected := true;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'Foreign requester identity was accepted'; END IF;
END $$;
RESET ROLE;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
SET LOCAL ROLE service_role;
INSERT INTO public.finance_payment_approvals(payee_name, amount, status)
  VALUES ('__SECURITY_TEST_PRIVATE_JOB__', 0.01, 'approved');
ROLLBACK;