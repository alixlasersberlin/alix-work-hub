import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoiceCustomerLink } from '@/lib/finance/invoice-customer-link';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { FileText, Loader2, ExternalLink, X, Plus, Trash2 } from 'lucide-react';
import { nextNumber } from '@/lib/number-ranges';
import { invoiceToday, addInvoiceDays, pdfBytes } from '@/lib/finance/invoice-document-rules';
import { invoiceArchive } from '@/lib/finance/invoice-archive';
import { generateInvoicePdfBase64 } from '@/lib/finance/invoice-pdf';
import LineDiscountInput from '@/components/sales/LineDiscountInput';
import { TenantConfirm } from '@/components/TenantConfirm';
import { tenantCreationBlock, tenantLabel } from '@/lib/tenant-lock';
import { calcLineDiscount, hasAnyLineDiscount, lineDiscountLabel, orderItemDiscount, type LineDiscountMode } from '@/lib/sales/line-discount';

type Props = {
  order: any;
  customer?: any;
  items?: any[];
  disabled?: boolean;
  onCreated?: (invoiceId: string, invoiceNumber: string) => void;
};

type LineItem = {
  name: string;
  description: string;
  quantity: number;
  rate: number;
  // Positionsrabatt vom Einzelpreis (Prozent oder Betrag je Stück)
  discount_mode?: LineDiscountMode;
  discount_value?: number;
};

const todayISO = invoiceToday;
const addDays = addInvoiceDays;
async function generateInvoiceNumber(source: string | null | undefined, caseNumber?: string | null) {
  const yr = new Date().getFullYear();
  const suffix = source === 'zoho_eu_2' ? '-AT' : '';
  const fallback = () => `RE-${yr}-${Math.floor(Math.random() * 90000 + 10000)}${suffix}`;
  const base = await nextNumber('invoice', fallback, { caseNumber: caseNumber ?? null });
  // AT-Suffix nur anhängen, wenn nicht schon enthalten (Fallback liefert es selbst)
  return suffix && !base.endsWith('-AT') ? `${base}${suffix}` : base;
}
function fmt(n: number) {
  return n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function formatAddress(a: any): string {
  if (!a) return '';
  if (typeof a === 'string') return a;
  if (typeof a !== 'object') return String(a);
  const line1 = [a.attention, a.company_name].filter(Boolean).join(' · ');
  const street = [a.address, a.street, a.street2].filter(Boolean).join(', ');
  const cityLine = [[a.zip || a.postal_code, a.city].filter(Boolean).join(' '), a.state]
    .filter(Boolean).join(', ');
  return [line1, street, cityLine, a.country].filter(Boolean).join('\n');
}
function pickCity(a: any, fallback?: string): string {
  if (a && typeof a === 'object' && a.city) return String(a.city);
  return fallback || '';
}

export default function CreateInvoiceDialog({ order, customer, items, disabled, onCreated }: Props) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [existingInvoice, setExistingInvoice] = useState<{ id: string; invoice_number: string | null } | null>(null);
  const [checking, setChecking] = useState(true);
  const savingRef = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const orderNumber: string | null = order?.order_number ?? null;
  const orderId: string | null = order?.id ?? null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!orderNumber && !orderId) { setChecking(false); return; }
      setChecking(true);
      let q = supabase.from('zoho_invoices').select('id, invoice_number, reference_number, raw_data').limit(1);
      if (orderNumber) q = q.eq('reference_number', orderNumber);
      const { data } = await q;
      let found: any = (data ?? [])[0] ?? null;
      if (!found && orderId) {
        const { data: d2 } = await supabase
          .from('zoho_invoices')
          .select('id, invoice_number, raw_data, reference_number')
          .contains('raw_data', { order_id: orderId } as any)
          .limit(1);
        found = (d2 ?? [])[0] ?? null;
      }
      if (!cancelled) {
        setExistingInvoice(found ? { id: found.id, invoice_number: found.invoice_number } : null);
        setChecking(false);
      }
    })();
    return () => { cancelled = true; };
  }, [orderNumber, orderId]);

  // Editable form fields
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(addDays(todayISO(), 14));
  const [customerName, setCustomerName] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [city, setCity] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [status, setStatus] = useState<'draft' | 'sent'>('sent');
  const [paymentStatus, setPaymentStatus] = useState('Offen');
  const [notes, setNotes] = useState('');
  const [taxRate, setTaxRate] = useState(19);
  const [tenantConfirmed, setTenantConfirmed] = useState(false);
  const tenantSources = [order?.source_system, customer?.source_system];
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  
  const [recipientEmail, setRecipientEmail] = useState('');


  const openDialog = useCallback(async () => {
    if (disabled || createdId || existingInvoice) return;
    // Prefill
    const caseNo = order?.case_number ?? (order?.order_number ? String(order.order_number).replace(/^AB-/, '') : null);
    setInvoiceNumber(await generateInvoiceNumber(order?.source_system, caseNo));
    setInvoiceDate(todayISO());
    setDueDate(addDays(todayISO(), 14));
    // Kundenstammdaten nachladen, falls Adresse/E-Mail nicht mitgeliefert wurden
    let cust: any = customer ?? null;
    const custId = customer?.id ?? order?.customer_id ?? null;
    const hasAddr = !!(order?.billing_address || customer?.billing_address);
    if (!hasAddr && custId) {
      const { data: c } = await supabase
        .from('customers')
        .select('id, company_name, contact_name, email, billing_address, shipping_address')
        .eq('id', custId)
        .maybeSingle();
      if (c) cust = { ...(customer ?? {}), ...c };
    }
    const rawAddr =
      order?.billing_address ??
      cust?.billing_address ??
      cust?.shipping_address ??
      order?.raw_data?.billing_address ??
      cust?.raw_data?.billing_address ??
      null;
    setCustomerName(
      cust?.company_name ||
      cust?.contact_name ||
      cust?.customer_name ||
      order?.customer_name ||
      (rawAddr && typeof rawAddr === 'object' ? rawAddr.attention || rawAddr.company_name : '') ||
      ''
    );
    setBillingAddress(formatAddress(rawAddr));
    setCity(pickCity(rawAddr, cust?.city || order?.city));
    setCurrency(order?.currency || 'EUR');
    setStatus('sent');
    setPaymentStatus('Offen');
    setNotes('');
    setTaxRate(19);
    setTenantConfirmed(false);
    setRecipientEmail(
      cust?.email ||
      order?.customer_email ||
      order?.raw_data?.email ||
      cust?.raw_data?.email ||
      ''
    );

    


    const source = Array.isArray(items) && items.length > 0
      ? items.map((it) => {
          const rate = Number(it?.rate ?? it?.price ?? 0);
          const d = orderItemDiscount({ ...it, rate });
          return {
            name: it?.item_name || it?.name || 'Position',
            description: it?.description || '',
            quantity: Number(it?.quantity ?? 1),
            rate,
            discount_mode: d.mode,
            discount_value: d.hasDiscount ? (d.mode === 'pct' ? d.value : d.unitDiscount) : 0,
          };
        })
      : [{
          name: order?.order_number ? `Auftrag ${order.order_number}` : 'Rechnungsposition',
          description: '',
          quantity: 1,
          rate: Number(order?.total_amount ?? order?.total ?? 0),
        }];
    setLineItems(source);
    setOpen(true);
  }, [createdId, customer, disabled, items, order]);

  const closeDialog = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
    }

    if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const subtotal = useMemo(
    () => lineItems.reduce((s, it) => s + calcLineDiscount(it).lineTotal, 0),
    [lineItems]
  );
  const taxAmount = useMemo(() => subtotal * (Number(taxRate) || 0) / 100, [subtotal, taxRate]);
  const total = useMemo(() => subtotal + taxAmount, [subtotal, taxAmount]);

  const updateItem = (idx: number, patch: Partial<LineItem>) => {
    setLineItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };
  const addItem = () => setLineItems((prev) => [...prev, { name: '', description: '', quantity: 1, rate: 0 }]);
  const removeItem = (idx: number) => setLineItems((prev) => prev.filter((_, i) => i !== idx));

  /** Empfänger ermitteln: Eingabefeld → Auftrag/Kunde → Nachschlag in customers */
  const resolveRecipient = async (): Promise<string | null> => {
    const direct = recipientEmail.trim();
    if (direct.includes('@')) return direct;
    const fallback =
      (customer as any)?.email ||
      (order as any)?.customer_email ||
      (order as any)?.raw_data?.email ||
      '';
    if (String(fallback).includes('@')) return String(fallback).trim();
    const custId = (customer as any)?.id ?? (order as any)?.customer_id ?? null;
    if (custId) {
      const { data } = await supabase
        .from('customers')
        .select('email')
        .eq('id', custId)
        .limit(1);
      const mail = (data ?? [])[0]?.email;
      if (mail && String(mail).includes('@')) return String(mail).trim();
    }

    return null;
  };

  const sendInvoiceEmail = async (invoiceId: string, to: string | null, legalNumber?: string | null) => {
    const displayNumber = legalNumber || invoiceNumber;


    const withDiscount = hasAnyLineDiscount(lineItems);
    const money = (n: number) => `${fmt(n)} ${currency}`;
    const rows = lineItems.map((it) => `
      <tr>
        <td style="padding:6px 8px;border-bottom:1px solid #eee">${it.name}${it.description ? `<br><span style="color:#666;font-size:12px">${it.description}</span>` : ''}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${it.quantity}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${money(Number(it.rate) || 0)}</td>
        ${withDiscount ? `<td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${lineDiscountLabel(it, money) || '—'}</td>` : ''}
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${money(calcLineDiscount(it).lineTotal)}</td>
      </tr>`).join('');

    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">
      <p>Guten Tag ${customerName || ''},</p>
      <p>anbei erhalten Sie Ihre Rechnung <strong>${displayNumber}</strong> vom ${new Date(invoiceDate).toLocaleDateString('de-DE')}.${legalNumber ? `<br><span style="color:#666;font-size:12px">Beleg-ID: ${invoiceNumber}</span>` : ''}</p>
      <table style="border-collapse:collapse;width:100%;margin:16px 0">
        <thead><tr>
          <th style="text-align:left;padding:6px 8px;border-bottom:2px solid #333">Position</th>
          <th style="text-align:right;padding:6px 8px;border-bottom:2px solid #333">Menge</th>
          <th style="text-align:right;padding:6px 8px;border-bottom:2px solid #333">Preis</th>
          ${withDiscount ? '<th style="text-align:right;padding:6px 8px;border-bottom:2px solid #333">Rabatt</th>' : ''}
          <th style="text-align:right;padding:6px 8px;border-bottom:2px solid #333">Betrag</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin:0">Zwischensumme: ${fmt(subtotal)} ${currency}<br>
      USt. (${taxRate}%): ${fmt(taxAmount)} ${currency}<br>
      <strong>Gesamt: ${fmt(total)} ${currency}</strong></p>
      <p>Zahlbar bis zum ${new Date(dueDate).toLocaleDateString('de-DE')}.</p>
      ${notes ? `<p>${notes}</p>` : ''}
      <p>Mit freundlichen Grüßen<br>Alix Lasers</p>
      <p style="color:#666;font-size:12px">Die Rechnung finden Sie zusätzlich als PDF im Anhang dieser E-Mail.</p>
    </div>`;

    let attachments: { filename: string; content: string; contentType: string }[] = [];
    try {
      const base64 = await generateInvoicePdfBase64({
        invoiceNumber: displayNumber,
        belegId: legalNumber ? invoiceNumber : null,
        invoiceDate,
        dueDate,
        customerName,
        customerAddress: billingAddress,
        customerNumber: (customer as any)?.customer_number ?? null,
        reference: orderNumber || null,
        currency,
        taxRate,
        items: lineItems,
        notes,
      });
      pdfBytes(base64);
      const archived = await invoiceArchive(invoiceId, 'zoho_invoices', base64);
      if (!archived) throw new Error('Original-PDF wurde nicht gespeichert');
      {
        attachments = [{
          filename: `${displayNumber}.pdf`,
          content: archived,
          contentType: 'application/pdf',
        }];
      }
    } catch (e) {
      console.error('Rechnungs-PDF konnte nicht erzeugt oder archiviert werden', e);
      toast.error('Rechnung erstellt, aber nicht versendet: PDF konnte nicht erzeugt oder gespeichert werden.');
      return;
    }

    if (!to) {
      toast.error('Original-PDF gespeichert, aber keine gültige Kunden-E-Mail hinterlegt – Rechnung nicht versendet.');
      return;
    }
    try {
      const { data: result, error: mailErr } = await supabase.functions.invoke('send-invoice-mail', {
        body: {
          to_email: to,
          to_name: customerName || undefined,
          subject: `Rechnung ${displayNumber}`,
          body_text: `Ihre Rechnung ${displayNumber} über ${fmt(total)} ${currency}, zahlbar bis ${new Date(dueDate).toLocaleDateString('de-DE')}. Die Rechnung finden Sie als PDF im Anhang.`,
          body_html: html,
          bcc: ['k.trinh@alix-operation.de'],
          invoice_number: displayNumber,
          invoice_id: invoiceId,
          attachments,
        },
      });
      if (mailErr || result?.error || result?.success !== true) throw mailErr || new Error(result?.error || 'Versand wurde nicht bestätigt; nicht automatisch erneut senden.');
      toast.success(`Rechnung inkl. PDF an ${to} versendet (BCC k.trinh@alix-operation.de)`);

    } catch (e: any) {
      toast.error('E-Mail-Versand fehlgeschlagen: ' + (e?.message ?? 'unbekannter Fehler'));
    }
  };

  const handleCreate = async () => {

    if (savingRef.current) return;
    if (existingInvoice) {
      toast.error(`Für diesen Auftrag existiert bereits Rechnung ${existingInvoice.invoice_number ?? ''}`);
      setOpen(false);
      return;
    }
    // Re-check DB right before insert to avoid races
    if (orderNumber) {
      const { data: dup } = await supabase
        .from('zoho_invoices')
        .select('id, invoice_number')
        .eq('reference_number', orderNumber)
        .limit(1);
      const existing = (dup ?? [])[0];
      if (existing) {
        setExistingInvoice({ id: existing.id, invoice_number: existing.invoice_number });
        toast.error(`Für diesen Auftrag existiert bereits Rechnung ${existing.invoice_number ?? ''}`);
        setOpen(false);
        return;
      }
    }
    const tenantBlock = tenantCreationBlock(tenantConfirmed, ...tenantSources);
    if (tenantBlock) { toast.error(tenantBlock); return; }
    if (!invoiceNumber.trim()) { toast.error('Rechnungsnummer fehlt'); return; }
    if (total <= 0) { toast.error('Rechnungsbetrag muss > 0 sein'); return; }

    savingRef.current = true;
    setSaving(true);

    const payload = {
      source_system: order?.source_system || 'zoho_eu_1',
      zoho_invoice_id: `manual-${crypto.randomUUID()}`,
      invoice_number: invoiceNumber.trim(),
      reference_number: order?.order_number ?? null,
      customer_id: invoiceCustomerLink(
        [order?.zoho_customer_id, customer?.zoho_customer_id, customer?.external_customer_id],
        customer?.id ?? order?.customer_id,
      ),
      customer_name: customerName || null,
      city: city || null,
      billing_address: billingAddress || null,
      invoice_date: invoiceDate,
      due_date: dueDate,
      total: Number(total.toFixed(2)),
      balance: Number(total.toFixed(2)),
      currency,
      status,
      payment_status: paymentStatus,
      raw_data: {
        created_from: 'order',
        invoice_pdf_archive_version: 1,
        tenant_confirmation: { tenant: tenantLabel(...tenantSources), source_system: order?.source_system || 'zoho_eu_1', confirmed_at: new Date().toISOString() },
        order_id: order?.id,
        order_number: order?.order_number,
        is_draft: status === 'draft',
        created_at: new Date().toISOString(),
        subtotal: Number(subtotal.toFixed(2)),
        tax_rate: Number(taxRate),
        tax_amount: Number(taxAmount.toFixed(2)),
        notes,
        line_items: lineItems.map((it) => {
          const d = calcLineDiscount(it);
          return {
            ...it,
            quantity: Number(it.quantity),
            rate: Number(it.rate),
            discount: d.hasDiscount ? d.discountTotal : 0,
            discount_mode: d.mode,
            discount_value: d.value,
            amount: d.lineTotal,
          };
        }),
      } as any,
      synced_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('zoho_invoices')
      .insert(payload as any)
      .select('id')
      .single();

    savingRef.current = false;
    setSaving(false);

    if (error) {
      toast.error('Rechnung konnte nicht erstellt werden: ' + error.message);
      return;
    }
    setCreatedId(data?.id ?? null);
    if (data?.id) onCreated?.(data.id, invoiceNumber);
    if (status === 'draft') {
      toast.success(`Entwurf ${invoiceNumber} gespeichert (keine Übergabe an Finance)`);
    } else {
      // Rechtssichere Rechnungsnummer (YYYY-MM-NNNN) serverseitig vergeben und sperren
      let legalNumber: string | null = null;
      if (data?.id) {
        const { data: num, error: numErr } = await (supabase as any)
          .rpc('assign_invoice_number', { p_invoice_id: data.id });
        if (numErr) {
          console.error('Rechnungsnummer konnte nicht vergeben werden', numErr);
          toast.error('Rechnungsnummer konnte nicht vergeben werden: ' + numErr.message);
        }
        else legalNumber = (num as string) ?? null;
      }
      toast.success(
        legalNumber
          ? `Rechnung Nr. ${legalNumber} erstellt und festgeschrieben (Beleg-ID ${invoiceNumber})`
          : `Rechnung ${invoiceNumber} erstellt und festgeschrieben`
      );
      // Automatischer Versand für jede festgeschriebene Rechnung
      void (async () => {
        const to = await resolveRecipient();
        await sendInvoiceEmail(data.id, to, legalNumber);
      })();
    }

    setOpen(false);

  };

  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        <Button
          size="sm"
          type="button"
          disabled={disabled || !!createdId || !!existingInvoice || checking}
          onClick={openDialog}
          className="gold-gradient text-primary-foreground"
          title={existingInvoice ? `Für diesen Auftrag existiert bereits Rechnung ${existingInvoice.invoice_number ?? ''}` : undefined}
        >
          <FileText className="w-4 h-4 mr-1.5" />
          {existingInvoice ? `Rechnung ${existingInvoice.invoice_number ?? ''} existiert` : createdId ? 'Rechnung erstellt' : 'Rechnung erstellen'}
        </Button>
        {(createdId || existingInvoice) && (
          <Link to="/finance/rechnungen" className="inline-flex items-center text-sm text-primary hover:underline">
            Zu Rechnungen <ExternalLink className="w-3.5 h-3.5 ml-1" />
          </Link>
        )}
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="create-invoice-title"
        className="fixed inset-0 z-[2147483647] m-auto w-[min(960px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-hidden rounded-xl border border-border bg-card p-0 text-foreground shadow-2xl backdrop:bg-background/85"
        onClose={() => setOpen(false)}
        onCancel={(e) => {
          e.preventDefault();
          closeDialog();
        }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) closeDialog();
        }}
      >
          <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
            <div className="flex shrink-0 items-center justify-between px-6 py-4 border-b border-border">
              <div>
                <h2 id="create-invoice-title" className="text-lg font-display font-bold">Rechnung erstellen</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  aus Auftrag {order?.order_number ?? ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDialog}
                className="p-2 rounded-md hover:bg-secondary text-muted-foreground"
                aria-label="Schließen"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs">Rechnungsnr.</Label>
                  <Input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} className="mt-1 bg-secondary border-border font-mono" />
                </div>
                <div>
                  <Label className="text-xs">Rechnungsdatum</Label>
                  <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className="mt-1 bg-secondary border-border" />
                </div>
                <div>
                  <Label className="text-xs">Fällig am</Label>
                  <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="mt-1 bg-secondary border-border" />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Kunde</Label>
                  <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="mt-1 bg-secondary border-border" />
                </div>
                <div>
                  <Label className="text-xs">Ort</Label>
                  <Input value={city} onChange={(e) => setCity(e.target.value)} className="mt-1 bg-secondary border-border" />
                </div>
                <div className="md:col-span-2">
                  <Label className="text-xs">Rechnungsadresse</Label>
                  <Textarea value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} rows={2} className="mt-1 bg-secondary border-border" />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-sm font-semibold">Positionen</Label>
                  <Button type="button" size="sm" variant="outline" onClick={addItem}>
                    <Plus className="w-3.5 h-3.5 mr-1" /> Position
                  </Button>
                </div>
                <div className="space-y-2">
                  {lineItems.map((it, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-start p-2 rounded-lg border border-border bg-secondary/40">
                      <div className="col-span-12 md:col-span-4">
                        <Input placeholder="Bezeichnung" value={it.name} onChange={(e) => updateItem(idx, { name: e.target.value })} className="bg-secondary border-border" />
                        <Input placeholder="Beschreibung (optional)" value={it.description} onChange={(e) => updateItem(idx, { description: e.target.value })} className="mt-1 bg-secondary border-border text-xs" />
                      </div>
                      <div className="col-span-3 md:col-span-1">
                        <Input type="number" step="1" placeholder="Menge" value={it.quantity} onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })} className="bg-secondary border-border font-mono" />
                      </div>
                      <div className="col-span-3 md:col-span-2">
                        <Input type="number" step="0.01" placeholder="Preis" value={it.rate} onChange={(e) => updateItem(idx, { rate: Number(e.target.value) })} className="bg-secondary border-border font-mono" />
                      </div>
                      <div className="col-span-3 md:col-span-2">
                        <LineDiscountInput mode={it.discount_mode} value={it.discount_value} label={`Rabatt Position ${idx + 1}`}
                          onChange={({ mode, value }) => updateItem(idx, { discount_mode: mode, discount_value: value })} />
                      </div>
                      <div className="col-span-2 md:col-span-2 text-right text-sm font-mono pt-2">
                        {calcLineDiscount(it).hasDiscount && <div className="text-xs text-muted-foreground line-through">{fmt(Number(it.quantity || 0) * Number(it.rate || 0))}</div>}
                        {fmt(calcLineDiscount(it).lineTotal)}
                      </div>
                      <div className="col-span-1 flex justify-end">
                        <Button type="button" size="icon" variant="ghost" onClick={() => removeItem(idx)} disabled={lineItems.length <= 1}>
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs">Währung</Label>
                  <Input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} className="mt-1 bg-secondary border-border font-mono" />
                </div>
                <div>
                  <Label className="text-xs">USt.-Satz (%)</Label>
                  <Input type="number" step="0.01" value={taxRate} onChange={(e) => setTaxRate(Number(e.target.value))} className="mt-1 bg-secondary border-border font-mono" />
                </div>
                <div>
                  <Label className="text-xs">Status</Label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'draft' | 'sent')}
                    className="mt-1 w-full h-10 rounded-md border border-border bg-secondary px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="draft">Entwurf</option>
                    <option value="sent">Festgeschrieben (versendet)</option>
                  </select>
                </div>
              </div>

              <div>
                <Label className="text-xs">Notiz (optional)</Label>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="mt-1 bg-secondary border-border" />
              </div>

              {status === 'sent' && (
                <div className="rounded-lg border border-border bg-secondary/40 p-3 space-y-2">
                  <p className="text-sm">Die Rechnung wird nach dem Festschreiben <strong>automatisch per E-Mail</strong> an den Kunden versendet.</p>
                  <div>
                    <Label className="text-xs">E-Mail Kunde</Label>
                    <Input type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} placeholder="kunde@example.com" className="mt-1 bg-secondary border-border" />
                    <p className="text-[11px] text-muted-foreground mt-1">Kopie (BCC) geht automatisch an k.trinh@alix-operation.de</p>
                  </div>
                </div>
              )}




              <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm font-mono space-y-1">
                <div className="flex justify-between"><span className="text-muted-foreground">Zwischensumme</span><span>{fmt(subtotal)} {currency}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">USt. ({taxRate}%)</span><span>{fmt(taxAmount)} {currency}</span></div>
                <div className="flex justify-between border-t border-border pt-1 mt-1 font-bold text-base"><span>Gesamt</span><span>{fmt(total)} {currency}</span></div>
              </div>
              <TenantConfirm sources={tenantSources} checked={tenantConfirmed} onCheckedChange={setTenantConfirmed} what="diese Rechnung" id="invoice-tenant-confirm" />
            </div>

            <div className="flex shrink-0 justify-end gap-2 px-6 py-4 border-t border-border">
              <Button type="button" variant="outline" onClick={closeDialog} disabled={saving}>Abbrechen</Button>
              <Button type="button" onClick={handleCreate} disabled={saving || !!tenantCreationBlock(tenantConfirmed, ...tenantSources)} className="gold-gradient text-primary-foreground">
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {status === 'draft' ? 'Als Entwurf speichern' : 'Rechnung festschreiben'}
              </Button>
            </div>
          </div>
      </dialog>
    </>
  );
}
