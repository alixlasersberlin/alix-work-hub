INSERT INTO public.bank_transaction_allocations
  (bank_transaction_id, invoice_id, invoice_number, customer_id, supplier_id, order_id,
   allocation_type, allocated_amount, currency, reversal_of, note, created_by)
WITH target(alloc_id, tx_id, invoice_id, amount) AS (VALUES
__TARGETS__
)
SELECT d.bank_transaction_id, d.invoice_id, d.invoice_number, d.customer_id, d.supplier_id, d.order_id,
       'gegenbuchung', -d.allocated_amount, d.currency, d.id,
       'Korrektur Doppelzuordnung: derselbe Bankumsatz war dieser Rechnung zweimal zugeordnet. Einzelabnahme Eigentümer 28.12.2026. Originalzuordnung bleibt erhalten.',
       NULL
FROM target t
JOIN public.bank_transaction_allocations d
  ON d.id = t.alloc_id AND d.bank_transaction_id = t.tx_id AND d.invoice_id = t.invoice_id
 AND d.allocated_amount = t.amount AND d.allocation_type = 'rechnung'
 AND d.reversal_of IS NULL AND d.currency = 'EUR'
JOIN public.bank_transactions b
  ON b.id = d.bank_transaction_id AND b.amount = t.amount AND b.currency = 'EUR'
 AND b.status = 'verbucht' AND NOT coalesce(b.is_return_debit, false) AND NOT coalesce(b.is_duplicate, false)
WHERE (SELECT count(*) = 2 AND count(*) FILTER (WHERE a.invoice_id = t.invoice_id AND a.allocated_amount = t.amount
                AND a.allocation_type = 'rechnung' AND a.reversal_of IS NULL) = 2
       FROM public.bank_transaction_allocations a WHERE a.bank_transaction_id = t.tx_id)
  AND (SELECT count(*) = 2 FROM public.bank_transaction_allocations a WHERE a.invoice_id = t.invoice_id)
  AND t.alloc_id = (SELECT a.id FROM public.bank_transaction_allocations a WHERE a.bank_transaction_id = t.tx_id
                    ORDER BY a.created_at DESC, a.id DESC LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM public.bank_transaction_allocations r
                  JOIN public.bank_transaction_allocations o ON o.id = r.reversal_of
                  WHERE o.bank_transaction_id = t.tx_id)
  AND NOT EXISTS (SELECT 1 FROM public.bank_return_debit_allocations r WHERE r.invoice_id = t.invoice_id)
  AND (SELECT count(*) = 1 AND min(i.total) = t.amount AND min(i.currency) = 'EUR' AND min(i.status) = 'paid'
       FROM (SELECT total, currency, status FROM public.zoho_invoices WHERE id::text = t.invoice_id
             UNION ALL
             SELECT total, currency, status FROM public.zoho_recurring_invoices WHERE id::text = t.invoice_id) i)
