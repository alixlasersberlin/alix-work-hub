import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { deliverDownload } from '@/lib/file-download';
import type { OfferSnapshot } from '@/lib/offers-store';
import { csvTable } from '@/lib/sales/lead-list-export';
import { offerExportHeaders, offerExportRows, type OfferExportDetail } from '@/lib/sales/offer-list-export';

const chunk = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** Loads positions and phone numbers of the marked offers through the caller's existing offer/customer access. */
async function loadDetails(numbers: string[]) {
  const details: Record<string, OfferExportDetail> = {};
  const customerOf: Record<string, string> = {};
  for (const part of chunk(numbers, 40)) {
    const { data, error } = await (supabase as any).from('offers')
      .select('offer_number, customer_id, phone:payload->customer->>phone, lines:payload->lines')
      .in('offer_number', part);
    if (error) throw error;
    for (const row of (data || []) as any[]) {
      details[row.offer_number] = { phone: row.phone, lines: row.lines };
      if (!String(row.phone || '').trim() && row.customer_id) customerOf[row.offer_number] = row.customer_id;
    }
  }
  const ids = [...new Set(Object.values(customerOf))];
  const phones: Record<string, string> = {};
  for (const part of chunk(ids, 100)) {
    const { data, error } = await supabase.from('customers').select('id, phone').in('id', part);
    if (error) throw error;
    for (const c of data || []) if (c.phone) phones[c.id] = c.phone;
  }
  for (const [nr, id] of Object.entries(customerOf)) if (phones[id]) details[nr].phone = phones[id];
  return details;
}

export function OfferSelectionExport({ offers }: { offers: OfferSnapshot[] }) {
  const numbers = useMemo(() => offers.map(o => o.offerNumber).sort(), [offers]);
  const { data: details, isError, refetch, isFetching } = useQuery({
    queryKey: ['offer-export-details', numbers],
    queryFn: () => loadDetails(numbers),
    enabled: numbers.length > 0,
    staleTime: 60_000,
  });
  const rows = useMemo(() => (details ? offerExportRows(offers, details) : null), [offers, details]);
  const key = rows ? JSON.stringify(rows) : '';
  const [pdf, setPdf] = useState<{ key: string; blob: Blob } | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setPdfFailed(false);
    if (!rows?.length) return;
    void Promise.all([import('jspdf'), import('jspdf-autotable'), import('@/lib/pdf-fonts')]).then(([{ default: JsPDF }, { default: autoTable }, { interRegular }]) => {
      const doc = new JsPDF({ orientation: 'landscape', format: 'a4' });
      doc.addFileToVFS('OfferExport.ttf', interRegular);
      doc.addFont('OfferExport.ttf', 'OfferExport', 'normal');
      doc.setFont('OfferExport', 'normal');
      doc.setFontSize(16);
      doc.text(`Angebote – ${rows.length} ausgewählt`, 12, 16);
      doc.setFontSize(8);
      doc.text(`Stand: ${new Date().toLocaleString('de-DE')}`, 12, 21);
      autoTable(doc, {
        head: [offerExportHeaders], body: rows, startY: 25, margin: 12, theme: 'grid',
        styles: { font: 'OfferExport', fontStyle: 'normal', fontSize: 7, overflow: 'linebreak', cellPadding: 2 },
        headStyles: { fontStyle: 'normal' },
        columnStyles: { 6: { halign: 'right' }, 8: { halign: 'right' }, 9: { halign: 'right' } },
        rowPageBreak: 'avoid',
      });
      if (active) setPdf({ key, blob: doc.output('blob') });
    }).catch(() => { if (active) { setPdfFailed(true); toast.error('PDF konnte nicht vorbereitet werden.'); } });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const pdfReady = !!rows && pdf?.key === key;
  const filename = `Angebote_${new Date().toISOString().slice(0, 10)}`;
  const deliver = (blob: Blob, suffix: string) => { void deliverDownload(blob, `${filename}.${suffix}`).catch(() => toast.error('Download fehlgeschlagen.')); };

  if (isError) {
    return <span className="flex items-center gap-2 text-sm text-destructive">
      Angebotsdaten für den Download konnten nicht geladen werden.
      <Button size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>Erneut versuchen</Button>
    </span>;
  }
  return <>
    <Button size="sm" variant="outline" disabled={!rows} onClick={() => rows && deliver(new Blob([csvTable(offerExportHeaders, rows)], { type: 'text/csv;charset=utf-8' }), 'csv')}>
      {!rows ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-2 h-4 w-4" />}CSV herunterladen
    </Button>
    <Button size="sm" variant="outline" disabled={!pdfReady} onClick={() => { if (pdf?.key === key) deliver(pdf.blob, 'pdf'); }}>
      {!pdfReady && !pdfFailed ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}PDF herunterladen
    </Button>
  </>;
}
