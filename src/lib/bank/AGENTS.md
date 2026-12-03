# src/lib/bank

- Confirming a return debit still books signed `ruecklastschrift` reversals against the invoice's unreversed booked payment allocations (planReturnDebitReversals) for a clean audit trail.
- Confirmed return debits override the balance-preservation trigger in the database (`bank_invoice_preserve_booked_balance` + `bank_invoice_return_debit_evidence`): effective paid = booked payments − corrections − max(reversals, confirmed return-debit allocations), so an invoice reopens even without a reversal and is never double-counted. Only return debits confirmed on/after `app_settings.bank_return_debit_reopen_since` count; re-read invoice balances after the return debit is marked confirmed, since reopening happens then.
