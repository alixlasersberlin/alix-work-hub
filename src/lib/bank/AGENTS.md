# src/lib/bank

- Confirming a return debit always books signed `ruecklastschrift` reversals against the invoice's unreversed booked payment allocations (planReturnDebitReversals) before reopening; otherwise the balance-preservation trigger keeps the invoice paid.
