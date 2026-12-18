import { Fragment, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatLastSend, loadLastSendDates } from '@/lib/geraetesperren/lastSend';
import { LockStatistics } from '@/components/geraetesperren/LockStatistics';
import { loadAllPages } from '@/lib/mediapaket/load-all-pages';
import { useQueryClient } from '@tanstack/react-query';
import { Lock, RefreshCw, Unlock, Pencil, Wallet, ChevronDown, ChevronRight, FileDown, Table as TableIcon, Mail, MessageSquare } from 'lucide-react';
import { ClipboardList } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/infinity/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { supabase } from '@/integrations/supabase/client';
import { SmsAlternativeFields } from '@/components/SmsAlternativeFields';
import { prepareSmsReview, smsReview, type SmsReviewState } from '@/lib/sms-review';
import { toast } from 'sonner';
import { GeraetesperrenTabs } from './GeraetesperrenTabs';
import { fillLockText, lockRecipients, smsPauseMs, SMS_PER_MINUTE, type LockRecipient } from '@/lib/geraetesperren/recipients';
import { useAuth } from '@/hooks/useAuth';
import { SendReportDialog } from '@/components/geraetesperren/SendReportDialog';
import { endSendRun, invokeErrorText, logSendResult, startSendRun, type SendRun } from '@/lib/geraetesperren/sendReportStore';
import { DeviceLockEditDialog, DeviceLockBookDialog, type DeviceLock } from '@/components/finance/DeviceLockDialogs';
import { InvoicePdfDialog, type PdfInvoiceRef } from '@/components/finance/InvoicePdfDialog';


const fmt = (n: number | null | undefined) =>
  n == null ? '—' : new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n);

type StatusKey = 'entwurf' | 'vorgeschlagen' | 'aktiv' | 'fehler' | 'aufgehoben';

const STATUS_META: Record<StatusKey, { label: string; className: string }> = {
  entwurf: { label: 'Entwurf', className: 'bg-muted text-muted-foreground border-border' },
  vorgeschlagen: { label: 'Vorgeschlagen', className: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
  aktiv: { label: 'Aktiv', className: 'bg-red-500/15 text-red-500 border-red-500/30' },
  fehler: { label: 'Fehler', className: 'bg-orange-600/15 text-orange-500 border-orange-600/30' },
  aufgehoben: { label: 'Aufgehoben', className: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' },
};

const FILTERS: { key: 'alle' | StatusKey; label: string }[] = [
  { key: 'alle', label: 'Alle' },
  { key: 'entwurf', label: 'Entwurf' },
  { key: 'vorgeschlagen', label: 'Vorgeschlagen' },
  { key: 'aktiv', label: 'Aktiv' },
  { key: 'fehler', label: 'Fehler' },
  { key: 'aufgehoben', label: 'Aufgehoben' },
];

function StatusBadge({ status }: { status: string | null }) {
  const meta = STATUS_META[(status ?? '') as StatusKey];
  return (
    <Badge variant="outline" className={meta?.className ?? 'bg-muted text-muted-foreground border-border'}>
      {meta?.label ?? (status ?? '—')}
    </Badge>
  );
}

export default function Geraetesperren() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'alle' | StatusKey>('aktiv');
  const { hasAnyRole } = useAuth();
  const canManage = hasAnyRole(['Admin', 'Super Admin']);
  const [editLock, setEditLock] = useState<DeviceLock | null>(null);
  const [bookLock, setBookLock] = useState<DeviceLock | null>(null);
  const [pdfInvoice, setPdfInvoice] = useState<PdfInvoiceRef | null>(null);
  const lockKeys = useMemo(() => rows.map(r => ({ id: r.id, key: String(r.customer_number ?? r.customer_id ?? r.customer_name ?? r.id) })), [rows]);
  const lastSend = useQuery({
    queryKey: ['geraetesperren-last-send', lockKeys],
    queryFn: () => loadLastSendDates(lockKeys),
    enabled: !loading,
  });
  const sendDate = (key: string, channel: 'email' | 'sms') => lastSend.isError ? 'Nicht verfügbar'
    : lastSend.isPending ? 'Lädt…' : formatLastSend(lastSend.data?.[key]?.[channel]);

  async function openPdf(r: any) {
    let q = supabase.from('zoho_invoices').select('zoho_invoice_id,invoice_number,source_system').limit(1);
    q = r.invoice_id ? q.eq('id', r.invoice_id) : q.eq('invoice_number', r.invoice_number);
    const { data } = await q;
    const inv = (data as any[])?.[0];
    if (!inv?.zoho_invoice_id) return toast.error('Keine Zoho-Rechnung gefunden');
    setPdfInvoice({
      zoho_invoice_id: inv.zoho_invoice_id,
      invoice_number: inv.invoice_number,
      source_system: inv.source_system,
    });
  }


  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await loadAllPages<any>((from, to) => supabase.from('device_locks' as any)
        .select('*').order('created_at', { ascending: false }).order('id').range(from, to));
      setRows(data);
      void queryClient.invalidateQueries({ queryKey: ['device-lock-payment-evidence'] });
    } catch (e: any) {
      setLoadError(e.message);
      toast.error(e.message);
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function release(id: string) {
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase
      .from('device_locks' as any)
      .update({ status: 'aufgehoben', released_at: new Date().toISOString(), released_by: u?.user?.id ?? null } as any)
      .eq('id', id);
    if (error) return toast.error(error.message);
    toast.success('Sperre aufgehoben');
    load();
  }

  const counts = useMemo(() => {
    const c: Record<string, number> = { alle: rows.length };
    for (const r of rows) c[r.status ?? '—'] = (c[r.status ?? '—'] ?? 0) + 1;
    return c;
  }, [rows]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (status !== 'alle' && (r.status ?? '') !== status) return false;
      if (!term) return true;
      return `${r.invoice_number ?? ''} ${r.customer_number ?? ''} ${r.customer_name ?? ''} ${r.lock_note ?? ''}`
        .toLowerCase()
        .includes(term);
    });
  }, [rows, q, status]);

  // Eine Zeile je Kunde – alle Rechnungen/Sperren des Kunden zusammengefasst
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; name: string; customerNumber: string; items: any[]; total: number }>();
    for (const r of filtered) {
      const key = String(r.customer_number ?? r.customer_id ?? r.customer_name ?? r.id);
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          name: r.customer_name ?? '—',
          customerNumber: String(r.customer_number ?? r.customer_id ?? '—'),
          items: [],
          total: 0,
        };
        map.set(key, g);
      }
      g.items.push(r);
      g.total += Number(r.amount) || 0;
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filtered]);

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const toggleGroup = (k: string) => setOpenGroups((s) => ({ ...s, [k]: !s[k] }));

  // Markierung (Auswahl) einzelner Sperren
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const toggleRow = (id: string) => setSelected((s) => ({ ...s, [id]: !s[id] }));
  const groupSelected = (g: { items: any[] }) => g.items.every((i) => selected[i.id]);
  const groupPartial = (g: { items: any[] }) => !groupSelected(g) && g.items.some((i) => selected[i.id]);
  const toggleGroupSelect = (g: { items: any[] }) => {
    const on = !groupSelected(g);
    setSelected((s) => {
      const n = { ...s };
      for (const i of g.items) n[i.id] = on;
      return n;
    });
  };
  const allSelected = filtered.length > 0 && filtered.every((r) => selected[r.id]);
  const toggleAll = () => {
    const on = !allSelected;
    setSelected(() => {
      const n: Record<string, boolean> = {};
      if (on) for (const r of filtered) n[r.id] = true;
      return n;
    });
  };
  const selectedRows = useMemo(() => filtered.filter((r) => selected[r.id]), [filtered, selected]);
  const exportRows = () => (selectedRows.length ? selectedRows : filtered);

  function exportCsv() {
    const data = exportRows();
    if (!data.length) return toast.error('Keine Datensätze zum Export');
    const head = ['Kd.-Nr.', 'Kunde', 'Rechnung', 'Betrag', 'Status', 'Rückl.-Datum', 'Sperrvermerk'];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [head.map(esc).join(';')];
    for (const r of data) {
      lines.push([
        r.customer_number ?? r.customer_id ?? '',
        r.customer_name ?? '',
        r.invoice_number ?? '',
        (Number(r.amount) || 0).toFixed(2).replace('.', ','),
        STATUS_META[(r.status ?? '') as StatusKey]?.label ?? r.status ?? '',
        r.return_date ?? '',
        r.lock_note ?? '',
      ].map(esc).join(';'));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geraetesperren_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`${data.length} Zeilen als CSV exportiert`);
  }

  async function exportPdf() {
    const data = exportRows();
    if (!data.length) return toast.error('Keine Datensätze zum Export');
    try {
      const [{ default: jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
      const autoTable: any = (autoTableMod as any).default || (autoTableMod as any).autoTable;
      const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });
      const pageW = doc.internal.pageSize.getWidth();

      doc.setFillColor(15, 15, 15);
      doc.rect(0, 0, pageW, 56, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(15);
      doc.text('Gerätesperren', 40, 26);
      doc.setFontSize(9);
      doc.setTextColor(200, 200, 200);
      doc.text(
        `Stand: ${new Date().toLocaleString('de-DE')} · ${data.length} Sperren${selectedRows.length ? ' (Auswahl)' : ''}`,
        40,
        42,
      );

      // Nach Kunde gruppiert ausgeben
      const byCustomer = new Map<string, any[]>();
      for (const r of data) {
        const k = `${r.customer_number ?? r.customer_id ?? '—'}|${r.customer_name ?? '—'}`;
        byCustomer.set(k, [...(byCustomer.get(k) ?? []), r]);
      }

      const body: any[] = [];
      let grand = 0;
      for (const [k, items] of byCustomer) {
        const [num, name] = k.split('|');
        const sum = items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
        grand += sum;
        body.push([
          { content: `${name}  ·  Kd.-Nr. ${num}  ·  ${items.length} Rechnung(en)`, colSpan: 5, styles: { fontStyle: 'bold', fillColor: [240, 240, 240] } },
          { content: fmt(sum), styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } },
        ]);
        for (const r of items) {
          body.push([
            r.invoice_number ?? '—',
            STATUS_META[(r.status ?? '') as StatusKey]?.label ?? r.status ?? '—',
            r.return_date ?? '—',
            String(r.lock_note ?? '').slice(0, 120),
            '',
            { content: fmt(Number(r.amount) || 0), styles: { halign: 'right' } },
          ]);
        }
      }
      body.push([
        { content: 'Gesamt', colSpan: 5, styles: { fontStyle: 'bold' } },
        { content: fmt(grand), styles: { fontStyle: 'bold', halign: 'right' } },
      ]);

      autoTable(doc, {
        startY: 72,
        head: [['Rechnung', 'Status', 'Rückl.-Datum', 'Sperrvermerk', '', 'Betrag']],
        body,
        styles: { fontSize: 8, cellPadding: 4 },
        headStyles: { fillColor: [15, 15, 15], textColor: 255 },
        columnStyles: { 0: { cellWidth: 100 }, 1: { cellWidth: 80 }, 2: { cellWidth: 80 }, 5: { cellWidth: 80 } },
        margin: { left: 40, right: 40 },
      });

      doc.save(`geraetesperren_${new Date().toISOString().slice(0, 10)}.pdf`);
      toast.success(`${data.length} Sperren als PDF exportiert`);
    } catch (e: any) {
      toast.error('PDF-Export fehlgeschlagen: ' + e.message);
    }
  }
  // ---------- Kundenmitteilung per E-Mail oder SMS ----------
  // Empfänger: die markierten Sperren, ohne Markierung alle angezeigten. Im Dialog lässt sich jeder Kunde ab- und anwählen.
  const LOCK_MAIL_SUBJECT = 'Sperrung Ihres Gerätes aufgrund offener Posten';
  const DEFAULT_LOCK_TEXT =
    'Sehr geehrte Kundin, sehr geehrter Kunde,\n\n' +
    'aufgrund offener Posten in Höhe von {betrag} (Rechnung(en): {rechnungen}) wird Ihr Gerät nun gesperrt.\n\n' +
    'Um das Gerät erneut zu aktivieren, senden Sie bitte den Einzahlungsschein über die volle offene Summe von {betrag} an service@alix-lasers.com.\n\n' +
    'Nach Prüfung des Zahlungseingangs wird Ihr Gerät umgehend wieder freigeschaltet.\n\n' +
    'Mit freundlichen Grüßen\nAlix Lasers – Buchhaltung';
  const DEFAULT_LOCK_SMS =
    'Alix Lasers: Aufgrund offener Posten von {betrag} wird Ihr Gerät gesperrt. ' +
    'Zur Freischaltung senden Sie bitte den Einzahlungsschein über {betrag} an service@alix-lasers.com.';
  const messageTargets = () => (selectedRows.length ? selectedRows : filtered);
  const [progress, setProgress] = useState('');
  // Versandbericht: wird vor der ersten Nachricht angelegt und je Kunde fortgeschrieben.
  const [reportOpen, setReportOpen] = useState(false);
  const [reportRun, setReportRun] = useState<string | null>(null);
  const showReport = (runId: string | null) => { setReportRun(runId); setReportOpen(true); };
  const asRecipient = (g: LockRecipient, address: string, ref?: string) =>
    ({ key: g.key, name: g.name, address: address.trim(), invoices: g.invoices, total: g.total, ...(ref ? { ref } : {}) });
  const REPORT_BLOCKED = 'Der Versandbericht konnte nicht angelegt werden – es wurde nichts versendet';
  const REPORT_STOPPED = 'Versand angehalten: Das Ergebnis konnte nicht im Versandbericht gespeichert werden. Bitte den Bericht prüfen, bevor erneut gesendet wird.';

  const [mailOpen, setMailOpen] = useState(false);
  const [mailBusy, setMailBusy] = useState(false);
  const [mailSubject, setMailSubject] = useState('');
  const [mailText, setMailText] = useState('');
  const [mailRows, setMailRows] = useState<(LockRecipient & { email: string })[]>([]);
  const mailChosen = mailRows.filter((g) => g.checked);

  async function openMail() {
    const list = lockRecipients(messageTargets()).map((g) => ({ ...g, email: '' }));
    if (!list.length) return toast.error('Keine Kunden in dieser Auswahl');
    await Promise.all(list.map(async (g) => {
      if (!g.name || g.name === '—') return;
      const esc = `%${g.name.replace(/[%,()]/g, ' ').trim()}%`;
      const { data } = await supabase.from('customers').select('email')
        .or(`company_name.ilike.${esc},contact_name.ilike.${esc}`).limit(5);
      g.email = (data ?? []).find((c: any) => c.email)?.email ?? '';
    }));
    setMailRows(list);
    setMailSubject('');
    setMailText('');
    setMailOpen(true);
  }

  async function sendMails() {
    if (!mailSubject.trim() || !mailText.trim()) return toast.error('Bitte Betreff und Text eingeben');
    if (!mailChosen.length) return toast.error('Bitte mindestens einen Kunden auswählen');
    setMailBusy(true);
    const stamp = Date.now();
    const refs = new Map(mailChosen.map((g) => [g.key, `device-lock-${g.key}-${stamp}`]));
    let run: SendRun;
    try {
      run = await startSendRun({
        channel: 'email', subject: mailSubject.trim(), text: mailText,
        recipients: mailChosen.map((g) => asRecipient(g, g.email, refs.get(g.key))),
        notSelected: mailRows.filter((g) => !g.checked).map((g) => asRecipient(g, g.email)),
      });
    } catch (e: any) {
      setMailBusy(false);
      return toast.error(REPORT_BLOCKED, { description: e?.message, duration: 12000 });
    }
    let ok = 0, fail = 0, skipped = 0, plain = 0, stopped = false;
    const errors: string[] = [];
    for (const [i, g] of mailChosen.entries()) {
      setProgress(`${i + 1} / ${mailChosen.length}`);
      if (!g.email.trim()) { skipped++; continue; }
      const { data, error } = await supabase.functions.invoke('send-transactional-email', {
        body: {
          templateName: 'customer-shipping-notice',
          recipientEmail: g.email.trim(),
          idempotencyKey: refs.get(g.key),
          highPriority: true,
          readReceipt: true,
          templateData: { subject: fillLockText(mailSubject.trim(), g, fmt), body: fillLockText(mailText, g, fmt) },
        },
      });
      const failed = !!(error || (data as any)?.error);
      const isPlain = !failed && (data as any)?.urgent_applied === false;
      if (failed) { fail++; errors.push(g.name); }
      else { ok++; if (isPlain) plain++; }
      try {
        await logSendResult(run, g.key, failed ? { status: 'failed', error: await invokeErrorText(data, error) } : { status: 'sent', plain: isPlain });
      } catch { stopped = true; break; }
    }
    try { await endSendRun(run, stopped ? 'report_write_failed' : 'complete'); } catch { /* Bericht zeigt den Lauf dann als abgebrochen */ }
    setMailBusy(false);
    setProgress('');
    setMailOpen(false);
    void lastSend.refetch();
    showReport(run.id);
    if (stopped) toast.error(REPORT_STOPPED, { duration: 15000 });
    toast[fail ? 'error' : 'success'](
      `${ok} gesendet${fail ? `, ${fail} fehlgeschlagen` : ''}${skipped ? `, ${skipped} ohne E-Mail übersprungen` : ''}${plain ? `, davon ${plain} ohne Prioritätskennzeichen` : ''}`,
      fail ? { description: `Nicht gesendet: ${errors.slice(0, 5).join(', ')}`, duration: 12000 } : undefined,
    );
  }

  const [smsOpen, setSmsOpen] = useState(false);
  const [smsBusy, setSmsBusy] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [smsRows, setSmsRows] = useState<(LockRecipient & { phone: string; review: SmsReviewState })[]>([]);
  const smsChosen = smsRows.filter((g) => g.checked);

  async function openSms() {
    const list = lockRecipients(messageTargets()).map((g) => ({ ...g, phone: '', review: { storedPhone: '', canOverride: false, reason: '', confirmed: false } as SmsReviewState }));
    if (!list.length) return toast.error('Keine Kunden in dieser Auswahl');
    const ok=await Promise.all(list.map(async g=>{try{const id=g.ids[0];if (!id) return false;const review=await prepareSmsReview('device_lock',id);g.review=review;g.phone=review.storedPhone;return true;}catch{return false;}}));
    const usable=list.filter((_,i)=>ok[i]);
    if (usable.length===0){toast.error('SMS-Vorgang nicht zugänglich');return;}
    if (usable.length<list.length) toast.warning(`${list.length-usable.length} Kunde(n) ohne zugeordneten Kunden übersprungen`,{description:list.filter((_,i)=>!ok[i]).map(g=>g.name).slice(0,8).join(', '),duration:12000});
    setSmsRows(usable);
    setSmsText('');
    setSmsOpen(true);
  }

  async function sendSms() {
    if (!smsText.trim()) return toast.error('Bitte einen Text eingeben');
    if (!smsChosen.length) return toast.error('Bitte mindestens einen Kunden auswählen');
    for(const g of smsChosen){if(!g.phone.trim()) continue;const check=smsReview(g.phone,[g.review.storedPhone],g.review.canOverride,g.review.confirmed,g.review.reason);if('error' in check){toast.error(check.error);return;}}
    setSmsBusy(true);
    let run: SendRun;
    try {
      run = await startSendRun({
        channel: 'sms', subject: '', text: smsText,
        recipients: smsChosen.map((g) => asRecipient(g, g.phone)),
        notSelected: smsRows.filter((g) => !g.checked).map((g) => asRecipient(g, g.phone)),
      });
    } catch (e: any) {
      setSmsBusy(false);
      return toast.error(REPORT_BLOCKED, { description: e?.message, duration: 12000 });
    }
    let ok = 0, fail = 0, skipped = 0, stopped = false;
    const errors: string[] = [];
    const pause = smsPauseMs(smsChosen.filter((g) => g.phone.trim()).length);
    let sentAny = false;
    for (const [i, g] of smsChosen.entries()) {
      setProgress(`${i + 1} / ${smsChosen.length}`);
      if (!g.phone.trim()) { skipped++; continue; }
      if (pause && sentAny) await new Promise((r) => setTimeout(r, pause));
      sentAny = true;
      const message = fillLockText(smsText, g, fmt);
      let failText = '';
      try {
        const { data, error } = await supabase.functions.invoke('op-light-send-sms', {
          body: { to: g.phone.trim(), message,record_type:'device_lock',record_id:g.ids[0],record_ids:g.ids,alternative_phone_confirmed:g.review.confirmed,alternative_phone_reason:g.review.reason },
        });
        if (error || (data as any)?.error) { fail++; failText = await invokeErrorText(data, error); errors.push(`${g.name}: ${failText}`); }
        else ok++;
      } catch (e: any) { fail++; failText = e?.message ?? 'Fehler'; errors.push(`${g.name}: ${failText}`); }
      try {
        await logSendResult(run, g.key, failText ? { status: 'failed', error: failText } : { status: 'sent' });
      } catch { stopped = true; break; }
    }
    try { await endSendRun(run, stopped ? 'report_write_failed' : 'complete'); } catch { /* Bericht zeigt den Lauf dann als abgebrochen */ }
    setSmsBusy(false);
    setProgress('');
    setSmsOpen(false);
    void lastSend.refetch();
    showReport(run.id);
    if (stopped) toast.error(REPORT_STOPPED, { duration: 15000 });
    if (errors.length) console.error('Kunden-SMS fehlgeschlagen:',errors.length);
    toast[fail ? 'error' : 'success'](`${ok} SMS gesendet${fail ? `, ${fail} fehlgeschlagen` : ''}${skipped ? `, ${skipped} ohne Nummer übersprungen` : ''}`,
      fail ? { description: errors.slice(0, 3).join(' · '), duration: 12000 } : undefined);
  }

  const pickAll = <T extends LockRecipient>(rows: T[], set: (fn: (rs: T[]) => T[]) => void) => {
    const all = rows.length > 0 && rows.every((g) => g.checked);
    return (
      <label className="flex items-center gap-2 text-sm font-medium">
        <Checkbox checked={all ? true : rows.some((g) => g.checked) ? 'indeterminate' : false}
          onCheckedChange={() => set((rs) => rs.map((x) => ({ ...x, checked: !all })))} />
        Alle auswählen · {rows.filter((g) => g.checked).length} von {rows.length} Kunden
      </label>
    );
  };

  return (
    <div className="container mx-auto px-4 py-8 space-y-6">
      <PageHeader icon={Lock} title="Gerätesperren" subtitle="Übersicht und Verwaltung gesperrter Geräte" noBreadcrumbs />
      <GeraetesperrenTabs />

      <LockStatistics locks={rows} loading={loading} error={loadError} />

      <Card className="border-red-500/30">
        <CardHeader className="space-y-3">
          <div className="flex flex-row items-center justify-between gap-3 flex-wrap">
            <CardTitle className="text-base flex items-center gap-2">
              Gerätesperren <Badge variant="destructive">{filtered.length}</Badge>
            </CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechnung / Kd.-Nr. / Kunde suchen…" className="w-64" />
              <Button variant="destructive" size="sm" onClick={openMail}><Mail className="w-4 h-4 mr-1" /> E-Mail senden</Button>
              <Button variant="outline" size="sm" onClick={openSms}><MessageSquare className="w-4 h-4 mr-1" /> SMS senden</Button>
              <Button variant="outline" size="sm" onClick={() => showReport(null)}><ClipboardList className="w-4 h-4 mr-1" /> Versandbericht</Button>
              <Button variant="outline" size="sm" onClick={exportPdf}><FileDown className="w-4 h-4 mr-1" /> PDF</Button>
              <Button variant="outline" size="sm" onClick={exportCsv}><TableIcon className="w-4 h-4 mr-1" /> CSV</Button>
              <Button variant="ghost" size="sm" aria-label="Aktualisieren" onClick={() => { void load(); void lastSend.refetch(); }}><RefreshCw className="w-4 h-4" /></Button>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {FILTERS.map((f) => (
              <Button
                key={f.key}
                size="sm"
                variant={status === f.key ? 'default' : 'outline'}
                onClick={() => setStatus(f.key)}
              >
                {f.label}
                <span className="ml-1.5 opacity-70">{counts[f.key] ?? 0}</span>
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {selectedRows.length > 0
              ? `${selectedRows.length} markiert – Export und Versand nur für die Markierung`
              : 'Keine Markierung – Export und Versand für alle angezeigten Sperren'}
            {selectedRows.length > 0 && (
              <Button variant="link" size="sm" className="h-auto p-0 ml-2" onClick={() => setSelected({})}>
                Auswahl zurücksetzen
              </Button>
            )}
          </p>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <p className="px-4 py-2 text-xs text-muted-foreground">
            Letzter bestätigter Versand aus den für Sie zugänglichen Protokollen · deutsche Ortszeit · „—“ = kein Nachweis. Keine Zustell- oder Lesebestätigung.
          </p>
          {lastSend.isError && <p role="alert" className="px-4 pb-2 text-sm text-destructive">Versanddaten konnten nicht geladen werden. Bitte aktualisieren.</p>}
          {loading ? (
            <p className="p-6 text-sm text-muted-foreground text-center">Lädt…</p>
          ) : filtered.length === 0 ? (
            <p className="p-8 text-sm text-muted-foreground text-center">Keine Gerätesperren in dieser Auswahl.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left">
                <tr>
                  <th className="p-2 w-8"><Checkbox checked={allSelected} onCheckedChange={toggleAll} /></th>
                  <th className="p-2">Kunde</th>
                  <th className="p-2">Kd.-Nr.</th>
                  <th className="p-2">Rechnungen</th>
                  <th className="p-2">Status</th>
                  <th className="p-2 text-right">Betrag</th>
                  <th className="p-2">Rückl.-Datum</th>
                  <th className="p-2 whitespace-nowrap">Letzte E-Mail</th>
                  <th className="p-2 whitespace-nowrap">Letzte SMS</th>
                  <th className="p-2"></th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => {
                  const open = !!openGroups[g.key];
                  const head = g.items[0];
                  const actions = (r: any) => (
                    <div className="flex items-center justify-end gap-2">
                      {canManage && (
                        <>
                          <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setEditLock(r as DeviceLock); }}>
                            <Pencil className="w-3.5 h-3.5 mr-1" /> Bearbeiten
                          </Button>
                          <Button size="sm" onClick={(e) => { e.stopPropagation(); setBookLock(r as DeviceLock); }}>
                            <Wallet className="w-3.5 h-3.5 mr-1" /> Buchen
                          </Button>
                        </>
                      )}
                      {r.status === 'aktiv' && (
                        <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); release(r.id); }}>
                          <Unlock className="w-3.5 h-3.5 mr-1" /> Aufheben
                        </Button>
                      )}
                    </div>
                  );

                  const statuses = Array.from(new Set(g.items.map((i) => i.status)));

                  return (
                    <Fragment key={g.key}>
                      {/* Eine Zeile je Kunde */}
                      <tr
                        className="border-t border-border hover:bg-red-500/5 cursor-pointer"
                        onClick={() => toggleGroup(g.key)}
                      >
                        <td className="p-2" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={groupSelected(g) ? true : groupPartial(g) ? 'indeterminate' : false}
                            onCheckedChange={() => toggleGroupSelect(g)}
                          />
                        </td>
                        <td className="p-2 font-medium">
                          <span className="inline-flex items-center gap-1">
                            {open ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                            {g.name}
                          </span>
                        </td>
                        <td className="p-2 font-mono text-xs whitespace-nowrap">{g.customerNumber}</td>
                        <td className="p-2 whitespace-nowrap">
                          <Badge variant="destructive">{g.items.length}</Badge>
                          <span className="ml-2 text-xs text-muted-foreground">
                            {g.items.map((i) => i.invoice_number).filter(Boolean).slice(0, 3).join(', ')}
                            {g.items.length > 3 ? ' …' : ''}
                          </span>
                        </td>
                        <td className="p-2 whitespace-nowrap space-x-1">
                          {statuses.map((s) => <StatusBadge key={String(s)} status={s} />)}
                        </td>
                        <td className="p-2 text-right whitespace-nowrap font-semibold">{fmt(g.total)}</td>
                        <td className="p-2 whitespace-nowrap">
                          {g.items.map((i) => i.return_date).filter(Boolean).sort().slice(-1)[0] ?? '—'}
                        </td>
                        <td className="p-2 whitespace-nowrap">{sendDate(g.key, 'email')}</td>
                        <td className="p-2 whitespace-nowrap">{sendDate(g.key, 'sms')}</td>
                        <td className="p-2 text-right">{g.items.length === 1 ? actions(head) : null}</td>
                      </tr>

                      {/* Aufgeklappte Rechnungszeilen */}
                      {open && g.items.map((r) => (
                        <tr key={r.id} className="border-t border-border bg-muted/20 hover:bg-red-500/5">
                          <td className="p-2">
                            <Checkbox checked={!!selected[r.id]} onCheckedChange={() => toggleRow(r.id)} />
                          </td>
                          <td className="p-2 pl-8 font-medium whitespace-nowrap">
                            {r.invoice_number ? (
                              <button
                                type="button"
                                onClick={() => openPdf(r)}
                                className="text-red-500 underline underline-offset-2 hover:text-red-400"
                              >
                                {r.invoice_number}
                              </button>
                            ) : '—'}
                          </td>
                          <td className="p-2 font-mono text-xs whitespace-nowrap">{r.customer_number ?? r.customer_id ?? '—'}</td>
                          <td className="p-2 text-xs text-muted-foreground max-w-[420px]">{r.lock_note}</td>
                          <td className="p-2 whitespace-nowrap"><StatusBadge status={r.status} /></td>
                          <td className="p-2 text-right whitespace-nowrap">{fmt(r.amount)}</td>
                          <td className="p-2 whitespace-nowrap">{r.return_date ?? '—'}</td>
                          <td className="p-2 whitespace-nowrap">{sendDate(g.key, 'email')}</td>
                          <td className="p-2 whitespace-nowrap">{sendDate(g.key, 'sms')}</td>
                          <td className="p-2 text-right">{actions(r)}</td>
                        </tr>
                      ))}

                    </Fragment>
                  );
                })}
              </tbody>

            </table>
          )}
        </CardContent>
      </Card>

      <DeviceLockEditDialog
        lock={editLock}
        open={!!editLock}
        onOpenChange={(v) => !v && setEditLock(null)}
        onSaved={load}
      />
      <DeviceLockBookDialog
        lock={bookLock}
        open={!!bookLock}
        onOpenChange={(v) => !v && setBookLock(null)}
        onBooked={load}
      />
      <InvoicePdfDialog
        invoice={pdfInvoice}
        open={!!pdfInvoice}
        onOpenChange={(v) => !v && setPdfInvoice(null)}
      />
      <SendReportDialog open={reportOpen} onOpenChange={setReportOpen} focusRunId={reportRun} />
      <Dialog open={mailOpen} onOpenChange={(v) => !mailBusy && setMailOpen(v)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>E-Mail an Kunden senden</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="destructive">Höchste Priorität</Badge>
              <Badge variant="outline">Lesebestätigung angefordert</Badge>
              <Button variant="link" size="sm" className="h-auto p-0 ml-auto"
                onClick={() => { setMailSubject(LOCK_MAIL_SUBJECT); setMailText(DEFAULT_LOCK_TEXT); }}>
                Vorlage Sperrankündigung einfügen
              </Button>
            </div>
            <Input placeholder="Betreff" maxLength={200} value={mailSubject} onChange={(e) => setMailSubject(e.target.value)} />
            <Textarea rows={9} placeholder="Ihr Text an den Kunden …" value={mailText} onChange={(e) => setMailText(e.target.value)} />
            <p className="text-xs text-muted-foreground">Platzhalter: {'{betrag}'} {'{rechnungen}'} {'{kunde}'} – werden je Kunde eingesetzt. Jeder Kunde erhält eine eigene E-Mail.</p>
            {pickAll(mailRows, setMailRows)}
            <div className="max-h-56 overflow-y-auto space-y-2 border border-border rounded-md p-2">
              {mailRows.map((g, i) => (
                <div key={g.key} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={g.checked} aria-label={`${g.name} auswählen`}
                    onCheckedChange={(v) => setMailRows((rs) => rs.map((x, j) => j === i ? { ...x, checked: v === true } : x))} />
                  <div className="flex-1 min-w-0">
                    <div className="truncate font-medium">{g.name}</div>
                    <div className="text-xs text-muted-foreground truncate">{fmt(g.total)} · {g.invoices.join(', ')}</div>
                  </div>
                  <Input className="w-64" placeholder="E-Mail fehlt" value={g.email}
                    onChange={(e) => setMailRows((rs) => rs.map((x, j) => j === i ? { ...x, email: e.target.value } : x))} />
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMailOpen(false)} disabled={mailBusy}>Abbrechen</Button>
            <Button variant="destructive" onClick={sendMails} disabled={mailBusy || !mailChosen.length}>
              <Mail className="w-4 h-4 mr-1" /> {mailBusy ? `Sendet… ${progress}` : `An ${mailChosen.length} Kunde(n) senden`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={smsOpen} onOpenChange={(v) => !smsBusy && setSmsOpen(v)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>SMS an Kunden senden</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center">
              <Button variant="link" size="sm" className="h-auto p-0 ml-auto" onClick={() => setSmsText(DEFAULT_LOCK_SMS)}>
                Vorlage Sperrankündigung einfügen
              </Button>
            </div>
            <Textarea rows={5} maxLength={600} placeholder="Ihr Text an den Kunden …" value={smsText} onChange={(e) => setSmsText(e.target.value)} />
            <p className="text-xs text-muted-foreground">Platzhalter: {'{betrag}'} {'{rechnungen}'} {'{kunde}'} · {smsText.length} Zeichen (max. 600)</p>
            {smsChosen.length > SMS_PER_MINUTE && (
              <p className="text-xs text-amber-500">Bei mehr als {SMS_PER_MINUTE} Empfängern wird gleichmäßig verteilt gesendet (etwa {SMS_PER_MINUTE} SMS je Minute). Bitte das Fenster bis zum Abschluss geöffnet lassen.</p>
            )}
            {pickAll(smsRows, setSmsRows)}
            <div className="max-h-56 overflow-y-auto space-y-2 border border-border rounded-md p-2">
              {smsRows.map((g, i) => (
                <div key={g.key} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={g.checked} aria-label={`${g.name} auswählen`}
                    onCheckedChange={(v) => setSmsRows((rs) => rs.map((x, j) => j === i ? { ...x, checked: v === true } : x))} />
                  <div className="flex-1 min-w-0">
                    <div className="truncate font-medium">{g.name}</div>
                    <div className="text-xs text-muted-foreground truncate">{fmt(g.total)} · {g.invoices.join(', ')}</div>
                  </div>
                  <SmsAlternativeFields phone={g.phone} review={g.review} recordNumber={g.invoices.join(', ')} onPhone={phone=>setSmsRows(rs=>rs.map((x,j)=>j===i?{...x,phone}:x))} onReview={patch=>setSmsRows(rs=>rs.map((x,j)=>j===i?{...x,review:{...x.review,...patch}}:x))} />
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSmsOpen(false)} disabled={smsBusy}>Abbrechen</Button>
            <Button variant="destructive" onClick={sendSms} disabled={smsBusy || !smsChosen.length}>
              <MessageSquare className="w-4 h-4 mr-1" /> {smsBusy ? `Sendet… ${progress}` : `An ${smsChosen.length} Kunde(n) senden`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
