import { OrderSelectionToolbar, OrderPageCheckbox } from '@/components/OrderSelectionToolbar';
import { useOrderSelection } from '@/hooks/useOrderSelection';
import { Checkbox } from '@/components/ui/checkbox';
import { loadAllPages } from '@/lib/mediapaket/load-all-pages';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Loader2, Search, ChevronRight, FileText, FileSignature, ShoppingCart, Receipt, Undo2, ArrowDownToLine, Layers, Pencil,
} from 'lucide-react';
import { EmptyState } from '@/components/infinity/EmptyState';
import { InvoicePdfDialog, type PdfInvoiceRef } from '@/components/finance/InvoicePdfDialog';
import { DocumentPreviewDialog } from '@/components/customer/DocumentPreviewDialog';
import CustomerCalls from './CustomerCalls';


type Kind = 'beleg' | 'angebot' | 'auftrag' | 'rechnung' | 'gutschrift' | 'zahlung';

type Row = {
  id: string;
  kind: Kind;
  date: string | null;
  number: string;
  title: string;
  status?: string | null;
  amount?: number | null;
  currency?: string | null;
  href?: string | null;
  zohoInvoiceId?: string | null;
  sourceSystem?: string | null;
  docId?: string | null;
};


const KIND_META: Record<Kind, { label: string; icon: any; className: string }> = {
  beleg: { label: 'Beleg', icon: FileText, className: 'bg-muted text-muted-foreground' },
  angebot: { label: 'Angebot', icon: FileSignature, className: 'bg-primary/15 text-primary' },
  auftrag: { label: 'Auftrag', icon: ShoppingCart, className: 'bg-blue-500/15 text-blue-400' },
  rechnung: { label: 'Rechnung', icon: Receipt, className: 'bg-amber-500/15 text-amber-400' },
  gutschrift: { label: 'Gutschrift', icon: Undo2, className: 'bg-purple-500/15 text-purple-400' },
  zahlung: { label: 'Zahlung', icon: ArrowDownToLine, className: 'bg-emerald-500/15 text-emerald-400' },
};

const PLURAL: Record<Kind, string> = {
  beleg: 'Belege',
  angebot: 'Angebote',
  auftrag: 'Aufträge',
  rechnung: 'Rechnungen',
  gutschrift: 'Gutschriften',
  zahlung: 'Zahlungen',
};

const fmtMoney = (n?: number | null, c?: string | null) =>
  n == null ? '—' : Number(n).toLocaleString('de-DE', { style: 'currency', currency: c || 'EUR' });

const fmtDate = (d?: string | null) => {
  if (!d) return '—';
  const dt = new Date(d.length <= 10 ? `${d}T00:00:00` : d);
  return isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('de-DE');
};

export default function CustomerAllTransactions({
  customerId,
  externalCustomerId,
  customerName,
}: {
  customerId: string;
  externalCustomerId?: string | null;
  customerName?: string | null;
}) {
  const { selected, setSelected, toggle: toggleOrder } = useOrderSelection();
  const [mailOrders, setMailOrders] = useState<any[]>([]);
  const navigate = useNavigate();
  const { roles } = useAuth();
  const canOpenOfferEditor = (roles ?? []).some(role =>
    ['Admin', 'Super Admin', 'Auftragsverwaltung', 'Order'].includes(role),
  );
  const [rows, setRows] = useState<Row[]>([]);
  const [callCount, setCallCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<Kind | 'all' | 'anruf'>('all');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [pdfInvoice, setPdfInvoice] = useState<PdfInvoiceRef | null>(null);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [docPreview, setDocPreview] = useState<{ id: string; title: string } | null>(null);
  const [docOpen, setDocOpen] = useState(false);

  const openRow = (r: Row) => {
    if (r.kind === 'rechnung' && r.zohoInvoiceId) {
      setPdfInvoice({
        zoho_invoice_id: r.zohoInvoiceId,
        invoice_number: r.number,
        source_system: r.sourceSystem ?? 'zoho_eu_1',
      });
      setPdfOpen(true);
      return;
    }
    if (r.kind === 'beleg' && r.docId) {
      setDocPreview({ id: r.docId, title: r.title });
      setDocOpen(true);
      return;
    }
    if (r.href) navigate(r.href);
  };


  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const ext = externalCustomerId || null;
      const name = customerName || null;

      const invQ = supabase
        .from('zoho_invoices')
        .select('id, invoice_number, invoice_date, status, payment_status, total, balance, currency, zoho_invoice_id, source_system')
        .order('invoice_date', { ascending: false })
        .limit(300);
      const cnQ = supabase
        .from('zoho_credit_notes')
        .select('id, creditnote_number, creditnote_date, status, total, currency')
        .order('creditnote_date', { ascending: false })
        .limit(200);

      const [offersRes, ordersRes, invRes, cnRes, payRes, docsRes] = await Promise.all([
        supabase
          .from('offers')
          .select('id, offer_number, offer_date, created_at, status, approval_status, total_gross')
          .eq('customer_id', customerId)
          .order('offer_date', { ascending: false })
          .limit(200),
        loadAllPages((from, to) => supabase
          .from('orders')
          .select('id, customer_id, order_number, order_date, order_status, total_amount, currency, source_system, customers(company_name, contact_name, email)')
          .eq('customer_id', customerId)
          .order('order_date', { ascending: false }).order('id').range(from, to)).then(data => ({ data })).catch(() => ({ data: [] })),
        ext ? invQ.eq('customer_id', ext) : name ? invQ.eq('customer_name', name) : invQ.eq('customer_id', '__none__'),
        ext ? cnQ.eq('customer_id', ext) : name ? cnQ.eq('customer_name', name) : cnQ.eq('customer_id', '__none__'),
        supabase
          .from('finance_transactions')
          .select('id, amount, currency, booking_date, reference, transaction_type, notes')
          .eq('customer_id', customerId)
          .order('booking_date', { ascending: false })
          .limit(300),
        supabase
          .from('alixdocs_documents')
          .select('id, title, document_date, created_at, status, original_filename')
          .eq('customer_id', customerId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      if (!cancelled) setMailOrders(ordersRes.data ?? []);
      const list: Row[] = [];

      (offersRes.data ?? []).forEach((o: any) =>
        list.push({
          id: `ang-${o.id}`,
          kind: 'angebot',
          date: o.offer_date || o.created_at,
          number: o.offer_number,
          title: `Angebot ${o.offer_number}`,
          status: o.approval_status === 'pending' ? 'In Freigabe' : o.status,
          amount: o.total_gross,
          currency: 'EUR',
          href: `/verkauf/angebot/neu?edit=${encodeURIComponent(o.offer_number)}`,
        }),
      );

      (ordersRes.data ?? []).forEach((o: any) =>
        list.push({
          id: `auf-${o.id}`,
          kind: 'auftrag',
          date: o.order_date,
          number: o.order_number,
          title: `Auftrag ${o.order_number}`,
          status: o.order_status,
          amount: o.total_amount,
          currency: o.currency,
          href: `/auftraege/${o.id}`,
        }),
      );

      (invRes.data ?? []).forEach((r: any) =>
        list.push({
          id: `inv-${r.id}`,
          kind: 'rechnung',
          date: r.invoice_date,
          number: r.invoice_number,
          title: `Rechnung ${r.invoice_number}`,
          status: r.payment_status || r.status,
          amount: r.total,
          currency: r.currency,
          zohoInvoiceId: r.zoho_invoice_id,
          sourceSystem: r.source_system,

        }),
      );

      (cnRes.data ?? []).forEach((r: any) =>
        list.push({
          id: `cn-${r.id}`,
          kind: 'gutschrift',
          date: r.creditnote_date,
          number: r.creditnote_number,
          title: `Gutschrift ${r.creditnote_number}`,
          status: r.status,
          amount: r.total,
          currency: r.currency,
        }),
      );

      (payRes.data ?? []).forEach((r: any) =>
        list.push({
          id: `pay-${r.id}`,
          kind: 'zahlung',
          date: r.booking_date,
          number: r.reference || '—',
          title: r.transaction_type ? `${r.transaction_type}${r.notes ? ` · ${r.notes}` : ''}` : r.notes || 'Zahlung',
          status: r.transaction_type,
          amount: r.amount,
          currency: r.currency,
        }),
      );

      (docsRes.data ?? []).forEach((r: any) =>
        list.push({
          id: `doc-${r.id}`,
          kind: 'beleg',
          date: r.document_date || r.created_at,
          number: r.original_filename || '—',
          title: r.title || r.original_filename || 'Dokument',
          status: r.status,
          docId: r.id,
          href: `/alixdocs/preview/${r.id}`,

        }),
      );

      list.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
      if (!cancelled) {
        setRows(list);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId, externalCustomerId, customerName]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (kind !== 'all' && r.kind !== kind) return false;
      if (!q) return true;
      return [r.number, r.title, r.status, r.amount != null ? String(r.amount) : '']
        .some((v) => (v ?? '').toString().toLowerCase().includes(q));
    });
  }, [rows, search, kind]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    rows.forEach((r) => { c[r.kind] = (c[r.kind] || 0) + 1; });
    return c;
  }, [rows]);

  const groups = useMemo(() => {
    return (Object.keys(KIND_META) as Kind[])
      .filter((k) => kind === 'all' || kind === k)
      .map((k) => ({ kind: k, items: filtered.filter((r) => r.kind === k) }));
  }, [filtered, kind]);

  const toggle = (k: Kind) =>
    setOpen((o) => ({ ...o, [k]: !o[k] }));

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }


  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Suche: Nummer, Betreff, Status, Betrag…"
            className="pl-9"
          />
        </div>
        <div className="mt-3">
          <Select value={kind} onValueChange={(v) => setKind(v as any)}>
            <SelectTrigger className="w-full sm:w-[240px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Alle Vorgänge ({rows.length + callCount})</SelectItem>
              <SelectItem value="anruf">Anrufe ({callCount})</SelectItem>
              {(Object.keys(KIND_META) as Kind[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {KIND_META[k].label} ({counts[k] || 0})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="mt-2 text-xs text-muted-foreground">{kind === 'anruf' ? 'Anrufe: Trefferzahl im Bereich unten' : `${filtered.length} weitere Einträge`}</div>
      </div>

      <div hidden={kind !== 'all' && kind !== 'anruf'}><CustomerCalls key={customerId} customerId={customerId} search={search} onCount={setCallCount} /></div>

      {kind === 'anruf' || (rows.length === 0 && callCount > 0) ? null : rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-8">
          <EmptyState icon={Layers} title="Keine Vorgänge" description="Für diesen Kunden liegen keine Vorgänge vor." />
        </div>
      ) : (
        <div className="space-y-3">
          {groups.map(({ kind: k, items }) => {
            const meta = KIND_META[k];
            const Icon = meta.icon;
            const isOpen = !!open[k];
            return (
              <div key={k} className="rounded-xl border border-border bg-card overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggle(k)}
                  className="w-full flex items-center gap-3 px-4 py-4 hover:bg-secondary/30 transition-colors text-left"
                >
                  <ChevronRight className={`w-4 h-4 text-muted-foreground transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                  <Icon className="w-4 h-4 text-muted-foreground" />
                  <span className="text-base font-semibold">{PLURAL[k]}</span>
                  <span className={`ml-auto inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${meta.className}`}>
                    {items.length}
                  </span>
                </button>

                {isOpen && k === 'auftrag' && <div className="px-4 pt-3"><OrderSelectionToolbar orders={mailOrders.filter(o => items.some(r => r.id === `auf-${o.id}`))} selected={selected} onSelectionChange={setSelected} /></div>}

                {isOpen && items.length === 0 && (
                  <div className="border-t border-border px-4 py-6 text-sm text-muted-foreground">Keine Einträge</div>
                )}
                {isOpen && items.length > 0 && (

                  <table className="w-full text-sm border-t border-border">
                    <thead className="bg-secondary/50 text-muted-foreground">
                      <tr>
                        {k === 'auftrag' && <th className="w-10 px-3 py-3"><OrderPageCheckbox orders={mailOrders.filter(o => items.some(r => r.id === `auf-${o.id}`))} selected={selected} onSelectionChange={setSelected} /></th>}
                        <th className="text-left px-4 py-3">Datum</th>
                        <th className="text-left px-4 py-3">Nummer</th>
                        <th className="text-left px-4 py-3">Bezeichnung</th>
                        <th className="text-left px-4 py-3">Status</th>
                        <th className="text-right px-4 py-3">Betrag</th>
                        {k === 'angebot' && canOpenOfferEditor && <th className="text-right px-4 py-3">Aktion</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {items.map((r) => (
                        <tr key={r.id} className="hover:bg-secondary/30">
                          {k === 'auftrag' && <td className="w-10 px-3 py-2"><Checkbox checked={selected.has(r.id.slice(4))} onCheckedChange={() => toggleOrder(r.id.slice(4))} aria-label={`Auftrag ${r.number} markieren`} /></td>}
                          <td className="px-4 py-2 whitespace-nowrap">{fmtDate(r.date)}</td>
                          <td className="px-4 py-2 font-medium">
                            {r.zohoInvoiceId || r.docId || r.href ? (
                              <button
                                type="button"
                                className="text-primary hover:underline text-left"
                                onClick={() => openRow(r)}
                              >
                                {r.number}
                              </button>
                            ) : (
                              r.number
                            )}
                          </td>
                          <td className="px-4 py-2 text-muted-foreground max-w-[320px] truncate">{r.title}</td>
                          <td className="px-4 py-2">
                            {r.status ? <Badge variant="outline" className="text-[10px]">{r.status}</Badge> : '—'}
                          </td>
                          <td className={`px-4 py-2 text-right font-medium ${r.kind === 'zahlung' ? 'text-success' : ''}`}>
                            {r.kind === 'beleg' ? '—' : fmtMoney(r.amount, r.currency)}
                          </td>
                          {k === 'angebot' && canOpenOfferEditor && (
                            <td className="px-4 py-2 text-right">
                              <Button variant="outline" size="sm" onClick={() => openRow(r)} aria-label={`Angebot ${r.number} bearbeiten`}>
                                <Pencil className="h-4 w-4 mr-1.5" /> Bearbeiten
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}

                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}

      <InvoicePdfDialog invoice={pdfInvoice} open={pdfOpen} onOpenChange={setPdfOpen} />
      <DocumentPreviewDialog
        documentId={docPreview?.id ?? null}
        title={docPreview?.title}
        open={docOpen}
        onOpenChange={setDocOpen}
      />

    </div>
  );
}
