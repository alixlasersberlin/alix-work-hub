import { useEffect, useMemo, useRef, useState } from 'react';
import { Printer, FileSpreadsheet, FileDown, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { deliverDownload } from '@/lib/file-download';
import { leadCsv, leadExportHeaders, leadExportRows, leadPrintHtml } from '@/lib/sales/lead-list-export';
import type { MyLead } from '@/lib/sales/my-leads';
import { toast } from 'sonner';

export function LeadSelectionToolbar({ leads, people, onClear }: { leads: MyLead[]; people: { id: string; full_name?: string | null }[]; onClear: () => void }) {
  const rows = leadExportRows(leads, people);
  const key = JSON.stringify(rows);
  const stableRows = useMemo(() => JSON.parse(key) as string[][], [key]);
  const [pdf, setPdf] = useState<{ key: string; blob: Blob } | null>(null);
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const [printReady, setPrintReady] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setPrintReady(false);
    if (!stableRows.length) return;
    void Promise.all([import('jspdf'), import('jspdf-autotable'), import('@/lib/pdf-fonts')]).then(([{ default: JsPDF }, { default: autoTable }, { interRegular }]) => {
      const doc = new JsPDF({ orientation: 'landscape', format: 'a4' });
      doc.addFileToVFS('LeadExport.ttf', interRegular);
      doc.addFont('LeadExport.ttf', 'LeadExport', 'normal');
      doc.setFont('LeadExport', 'normal');
      doc.setFontSize(16);
      doc.text(`Meine Leads – ${stableRows.length} ausgewählt`, 12, 16);
      autoTable(doc, { head: [leadExportHeaders], body: stableRows, startY: 23, margin: 12, theme: 'grid', styles: { font: 'LeadExport', fontStyle: 'normal', fontSize: 7, overflow: 'linebreak', cellPadding: 2 }, headStyles: { fontStyle: 'normal' }, rowPageBreak: 'avoid' });
      if (active) setPdf({ key, blob: doc.output('blob') });
    }).catch(() => { if (active) { setFailed(true); toast.error('PDF konnte nicht vorbereitet werden.'); } });
    return () => { active = false; };
  }, [key, stableRows]);
  const ready = pdf?.key === key;
  const filename = `Meine_Leads_${new Date().toISOString().slice(0, 10)}`;
  const deliver = (blob: Blob, suffix: string) => { void deliverDownload(blob, `${filename}.${suffix}`).catch(() => toast.error('Download fehlgeschlagen.')); };
  return <div className="flex flex-wrap items-center gap-2 border-y border-border py-3" aria-label="Auswahlaktionen">
    <span role="status" className="mr-2 text-sm text-muted-foreground">{leads.length} ausgewählt</span>
    <Button variant="outline" size="sm" disabled={!leads.length || !printReady} onClick={() => frame.current?.contentWindow?.print()}><Printer className="mr-2 h-4 w-4" />Drucken</Button>
    <Button variant="outline" size="sm" disabled={!leads.length} onClick={() => deliver(new Blob([leadCsv(stableRows)], { type: 'text/csv;charset=utf-8' }), 'csv')}><FileSpreadsheet className="mr-2 h-4 w-4" />CSV herunterladen</Button>
    <Button variant="outline" size="sm" disabled={!leads.length || !ready} onClick={() => { if (pdf?.key === key) deliver(pdf.blob, 'pdf'); }}>{leads.length > 0 && !ready && !failed ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}PDF herunterladen</Button>
    <Button variant="ghost" size="icon" disabled={!leads.length} aria-label="Auswahl aufheben" title="Auswahl aufheben" onClick={onClear}><X className="h-4 w-4" /></Button>
    {leads.length > 0 && <iframe ref={frame} title="Druckansicht der ausgewählten Leads" className="hidden" srcDoc={leadPrintHtml(stableRows)} onLoad={() => setPrintReady(true)} />}
  </div>;
}