# src/lib/finance
- Invoices created in AlixWork set customer_id through invoiceCustomerLink (source-system ID first, internal customer UUID as fallback, never a name match); a null customer_id drops the invoice out of dunning and the customer file.

- New locally created invoices mark invoice_pdf_archive_version; invoice-pdf-archive authorizes each invoice through caller RLS and stores insert-only private PDFs before dispatch, so preview, download and mail reuse exact bytes. Drafts and legacy invoices must not be backfilled as issued originals.
- Invoice calendar dates use invoiceToday/addInvoiceDays (Europe/Berlin); UTC remains correct for audit timestamps. Confirmed invoice company identity is shared separately from unconfirmed tax IDs and bank details.
