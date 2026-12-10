# src/lib/finance
- Invoices created in AlixWork set customer_id through invoiceCustomerLink (source-system ID first, internal customer UUID as fallback, never a name match); a null customer_id drops the invoice out of dunning and the customer file.
