import { useEffect, useMemo, useState } from 'react';
import { Gavel, Plus, Scale, ShieldAlert, Trash2 } from 'lucide-react';
import { useCanDelete } from '@/hooks/useCanDelete';
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from '@/components/ui/alert-dialog';
import { supabase } from '@/integrations/supabase/client';
import { RECURRING_OPERATIONAL } from '@/lib/finance/invoiceDuplicates';
import { DataCard } from '@/components/PageShell';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/infinity/PageHeader';
import { SkeletonTable } from '@/components/infinity/Skeleton';
import { EmptyState } from '@/components/infinity/EmptyState';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { HANDOVER_LABEL, legalKindToHandover } from '@/lib/finance/handover';

const fmt = (n: any) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(Number(n ?? 0));
const date = (d: any) => (d ? new Date(d).toLocaleDateString('de-DE') : '—');

const KIND_LABEL: Record<string, string> = { inkasso: 'Inkasso', anwalt: 'Anwalt', mahnbescheid: 'Mahnbescheid', klage: 'Klage', vollstreckung: 'Vollstreckung' };
// Übergabeformular: zusätzlich Insolvenzverwalter (wird als Insolvenzverfahren geführt)
const HANDOVER_KIND_LABEL: Record<string, string> = { ...KIND_LABEL, insolvenz: 'Insolvenzverwalter' };
const todayIso = () => new Date().toISOString().slice(0, 10);
// Zeichen mit Sonderbedeutung im Suchfilter entfernen
const cleanSearch = (q: string) => q.replace(/[,()%*\\"']/g, ' ').trim();

type Cust = { id: string; company_name: string | null; contact_name: string | null; external_customer_id: string | null; city?: string | null };
type OpenInv = {
  key: string; invoice_number: string | null; due_date: string | null; balance: number; currency: string | null;
  handed_over_to: string | null; handed_over_partner: string | null;
  items: { source: 'invoice' | 'recurring'; id: string }[];
};
const STATUS_VARIANT: Record<string, any> = { open: 'default', in_progress: 'secondary', recovered: 'outline', lost: 'destructive', closed: 'outline' };

export default function FinanceCollectLegal() {
  const canDelete = useCanDelete();
  const [legal, setLegal] = useState<any[]>([]);
  const [insol, setInsol] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [delTarget, setDelTarget] = useState<any>(null);
  const [deleting, setDeleting] = useState(false);


  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Cust[]>([]);
  const [customer, setCustomer] = useState<Cust | null>(null);
  const [openInv, setOpenInv] = useState<OpenInv[]>([]);
  const [invLoading, setInvLoading] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState('inkasso');
  const [partner, setPartner] = useState('');
  const [fileNumber, setFileNumber] = useState('');
  const [handoverDate, setHandoverDate] = useState(todayIso());
  const [saving, setSaving] = useState(false);

  // Kundensuche (echte Kundenverknüpfung)
  useEffect(() => {
    const q = cleanSearch(search);
    if (customer || q.length < 2) { setResults([]); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      const { data } = await supabase.from('customers')
        .select('id, company_name, contact_name, external_customer_id, city')
        .or(`company_name.ilike.%${q}%,contact_name.ilike.%${q}%,external_customer_id.ilike.%${q}%`)
        .limit(8);
      if (!cancelled) setResults((data as any) ?? []);
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [search, customer]);

  // Offene Rechnungen des gewählten Kunden
  useEffect(() => {
    setPicked(new Set());
    if (!customer) { setOpenInv([]); return; }
    let cancelled = false;
    (async () => {
      setInvLoading(true);
      const keys = [customer.external_customer_id, customer.id].filter(Boolean) as string[];
      const cols = 'id, invoice_number, due_date, balance, currency, status, handed_over_to, handed_over_partner';
      const [a, b] = await Promise.all([
        (supabase.from('zoho_invoices') as any).select(cols).in('customer_id', keys).gt('balance', 0).order('due_date', { ascending: true }).limit(500),
        (supabase.from(RECURRING_OPERATIONAL as any) as any).select(cols).in('customer_id', keys).gt('balance', 0).order('due_date', { ascending: true }).limit(500),
      ]);
      if (cancelled) return;
      if (a.error || b.error) toast({ title: 'Rechnungen konnten nicht geladen werden', description: (a.error ?? b.error).message, variant: 'destructive' });
      const map = new Map<string, OpenInv>();
      const add = (rows: any[], source: 'invoice' | 'recurring') => rows
        .filter((r) => !['void', 'draft', 'cancelled'].includes(String(r.status ?? '').toLowerCase()))
        .forEach((r) => {
          // dieselbe Rechnung kann in beiden Quellen liegen: einmal anzeigen, beide kennzeichnen
          const key = r.invoice_number ? `n:${r.invoice_number}` : `${source}:${r.id}`;
          const cur = map.get(key);
          if (cur) { cur.items.push({ source, id: r.id }); cur.handed_over_to = cur.handed_over_to ?? r.handed_over_to; return; }
          map.set(key, {
            key, invoice_number: r.invoice_number, due_date: r.due_date, balance: Number(r.balance ?? 0), currency: r.currency,
            handed_over_to: r.handed_over_to ?? null, handed_over_partner: r.handed_over_partner ?? null, items: [{ source, id: r.id }],
          });
        });
      add((a.data as any[]) ?? [], 'invoice');
      add((b.data as any[]) ?? [], 'recurring');
      setOpenInv(Array.from(map.values()));
      setInvLoading(false);
    })();
    return () => { cancelled = true; };
  }, [customer]);

  const pickedSum = useMemo(() => openInv.filter((r) => picked.has(r.key)).reduce((a, r) => a + r.balance, 0), [openInv, picked]);
  const togglePick = (key: string) => setPicked((prev) => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });
  const resetForm = () => { setCustomer(null); setSearch(''); setPartner(''); setFileNumber(''); setHandoverDate(todayIso()); setPicked(new Set()); };

  const load = async () => {
    setLoading(true);
    const [l, i] = await Promise.all([
      supabase.from('collect_legal_cases' as any).select('*').order('created_at', { ascending: false }).limit(300),
      supabase.from('collect_insolvencies' as any).select('*').order('created_at', { ascending: false }).limit(300),
    ]);
    if (l.error) toast({ title: 'Laden fehlgeschlagen', description: l.error.message, variant: 'destructive' });
    setLegal((l.data as any) ?? []);
    setInsol((i.data as any) ?? []);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const create = async () => {
    if (!customer) { toast({ title: 'Bitte einen Kunden auswählen', variant: 'destructive' }); return; }
    if (picked.size === 0) { toast({ title: 'Bitte mindestens eine Rechnung ankreuzen', variant: 'destructive' }); return; }
    if (!handoverDate) { toast({ title: 'Abgabedatum fehlt', variant: 'destructive' }); return; }
    setSaving(true);
    const items = openInv.filter((r) => picked.has(r.key)).flatMap((r) => r.items);
    const { error } = await (supabase as any).rpc('collect_handover_case', {
      p_customer_id: customer.id,
      p_kind: kind,
      p_date: handoverDate,
      p_items: items,
      p_partner: partner,
      p_file_number: fileNumber,
    });
    setSaving(false);
    if (error) { toast({ title: 'Übergabe fehlgeschlagen', description: error.message, variant: 'destructive' }); return; }
    toast({
      title: 'Fall übergeben',
      description: `${picked.size} Rechnung(en) als „${HANDOVER_LABEL[legalKindToHandover(kind)]}“ gekennzeichnet und für das Mahnwesen gesperrt.`,
    });
    resetForm();
    load();
  };

  const setStatus = async (id: string, status: string) => {
    const patch: any = { status };
    if (status === 'closed' || status === 'recovered' || status === 'lost') patch.closed_at = new Date().toISOString();
    const { error } = await supabase.from('collect_legal_cases' as any).update(patch).eq('id', id);
    if (error) { toast({ title: 'Fehler', description: error.message, variant: 'destructive' }); return; }
    load();
  };

  const confirmDelete = async () => {
    if (!delTarget) return;
    setDeleting(true);
    const { error } = await supabase.from('collect_legal_cases' as any).delete().eq('id', delTarget.id);
    setDeleting(false);
    if (error) { toast({ title: 'Löschen fehlgeschlagen', description: error.message, variant: 'destructive' }); return; }
    toast({ title: 'Rechtsfall gelöscht' });
    setDelTarget(null);
    load();
  };

  const openClaims = legal.filter((r) => !['closed', 'recovered', 'lost'].includes(r.status)).reduce((a, r) => a + Number(r.claim_amount ?? 0), 0);
  const recovered = legal.reduce((a, r) => a + Number(r.recovered_amount ?? 0), 0);
  const insolSum = insol.reduce((a, r) => a + Number(r.claim_amount ?? 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Recht & Inkasso" subtitle="Übergaben an Anwalt/Inkasso, Titel und Insolvenzverfahren" icon={Gavel} />

      <div className="grid gap-4 md:grid-cols-3">
        <DataCard title="Offene Forderungen in Rechtsverfolgung"><div className="text-2xl font-semibold">{fmt(openClaims)}</div></DataCard>
        <DataCard title="Realisiert"><div className="text-2xl font-semibold text-emerald-500">{fmt(recovered)}</div></DataCard>
        <DataCard title="Insolvenzforderungen"><div className="text-2xl font-semibold">{fmt(insolSum)}</div></DataCard>
      </div>

      <DataCard title="Neuen Fall übergeben" icon={<Plus className="h-4 w-4 text-primary" />}>
        <div className="space-y-4">
          <div>
            <Label htmlFor="ho-customer">Kunde</Label>
            {customer ? (
              <div className="mt-1 flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                <span className="font-medium">{customer.company_name || customer.contact_name || '—'}{customer.city ? ` · ${customer.city}` : ''}</span>
                <Button size="sm" variant="ghost" onClick={resetForm}>Anderen Kunden wählen</Button>
              </div>
            ) : (
              <>
                <Input id="ho-customer" className="mt-1" placeholder="Kundenname, Firma oder Kundennummer suchen…" value={search} onChange={(e) => setSearch(e.target.value)} />
                {results.length > 0 && (
                  <div className="mt-1 divide-y divide-border rounded-md border border-border" role="listbox" aria-label="Gefundene Kunden">
                    {results.map((c) => (
                      <button key={c.id} type="button" role="option" aria-selected={false} className="block w-full px-3 py-2 text-left text-sm hover:bg-muted/40" onClick={() => setCustomer(c)}>
                        {c.company_name || c.contact_name || '—'}
                        <span className="text-muted-foreground">{c.company_name && c.contact_name ? ` · ${c.contact_name}` : ''}{c.city ? ` · ${c.city}` : ''}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {customer && (
            <div>
              <div className="mb-1 text-sm font-medium">Offene Rechnungen des Kunden</div>
              {invLoading ? <SkeletonTable /> : openInv.length === 0 ? (
                <p className="text-sm text-muted-foreground">Dieser Kunde hat keine offenen Rechnungen.</p>
              ) : (
                <div className="max-h-72 overflow-auto rounded-md border border-border">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-b border-border">
                        <th className="w-10 px-3 py-2" />
                        <th className="text-left">Rechnung</th>
                        <th className="text-left">Fällig</th>
                        <th className="pr-3 text-right">Offen</th>
                        <th className="text-left">Abgabe</th>
                      </tr>
                    </thead>
                    <tbody>
                      {openInv.map((r) => (
                        <tr key={r.key} className="border-b border-border/60 last:border-0">
                          <td className="px-3 py-2">
                            <Checkbox
                              checked={picked.has(r.key)}
                              disabled={!!r.handed_over_to}
                              onCheckedChange={() => togglePick(r.key)}
                              aria-label={`Rechnung ${r.invoice_number ?? ''} auswählen`}
                            />
                          </td>
                          <td className="font-medium">{r.invoice_number ?? '—'}</td>
                          <td>{date(r.due_date)}</td>
                          <td className="pr-3 text-right tabular-nums">{fmt(r.balance)}</td>
                          <td>{r.handed_over_to ? <Badge variant="outline">Bereits abgegeben{r.handed_over_partner ? ` · ${r.handed_over_partner}` : ''}</Badge> : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-5">
            <div>
              <Label>Abgegeben an</Label>
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(HANDOVER_KIND_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="ho-date">Abgabedatum</Label>
              <Input id="ho-date" type="date" className="mt-1" value={handoverDate} onChange={(e) => setHandoverDate(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="ho-partner">Partner / Kanzlei</Label>
              <Input id="ho-partner" className="mt-1" placeholder="z. B. Coface" maxLength={200} value={partner} onChange={(e) => setPartner(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="ho-file">Aktenzeichen (optional)</Label>
              <Input id="ho-file" className="mt-1" maxLength={200} value={fileNumber} onChange={(e) => setFileNumber(e.target.value)} />
            </div>
            <div className="flex flex-col justify-end">
              <div className="mb-1 text-xs text-muted-foreground">{picked.size} Rechnung(en) · {fmt(pickedSum)}</div>
              <Button onClick={create} disabled={saving || !customer || picked.size === 0 || !handoverDate}>
                {saving ? 'Übergibt…' : 'Übergeben'}
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Nur die angekreuzten Rechnungen werden für das Mahnwesen gesperrt. Neue Rechnungen und Raten dieses Kunden laufen normal weiter.
          </p>
        </div>
      </DataCard>

      <DataCard title={`Rechtsfälle (${legal.length})`} icon={<Scale className="h-4 w-4 text-primary" />}>
        {loading ? <SkeletonTable /> : legal.length === 0 ? (
          <EmptyState title="Keine Rechtsfälle" description="Es wurden noch keine Forderungen an Anwalt oder Inkasso übergeben." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 text-left">Kunde</th>
                  <th className="text-left">Art</th>
                  <th className="text-left">Partner</th>
                  <th className="text-left">Aktenzeichen</th>
                  <th className="text-right">Forderung</th>
                  <th className="text-right">Realisiert</th>
                  <th className="text-left">Übergeben</th>
                  <th className="text-left">Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {legal.map((r, i) => (
                  <tr key={r.id} className={i % 2 ? 'bg-muted/20' : ''}>
                    <td className="py-2 font-medium">{r.customer_name ?? '—'}</td>
                    <td>{KIND_LABEL[r.kind] ?? r.kind}</td>
                    <td>{r.partner_name ?? '—'}</td>
                    <td className="font-mono text-xs">{r.file_number ?? '—'}</td>
                    <td className="text-right">{fmt(r.claim_amount)}</td>
                    <td className="text-right">{fmt(r.recovered_amount)}</td>
                    <td>{date(r.handed_over_at)}</td>
                    <td><Badge variant={STATUS_VARIANT[r.status] ?? 'secondary'}>{r.status}</Badge></td>
                    <td className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Select value={r.status} onValueChange={(v) => setStatus(r.id, v)}>
                          <SelectTrigger className="h-8 w-[150px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="open">Offen</SelectItem>
                            <SelectItem value="in_progress">In Bearbeitung</SelectItem>
                            <SelectItem value="recovered">Realisiert</SelectItem>
                            <SelectItem value="lost">Ausfall</SelectItem>
                            <SelectItem value="closed">Abgeschlossen</SelectItem>
                          </SelectContent>
                        </Select>
                        {canDelete && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            title="Rechtsfall löschen"
                            onClick={() => setDelTarget(r)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      <DataCard title={`Insolvenzen (${insol.length})`} icon={<ShieldAlert className="h-4 w-4 text-primary" />}>
        {insol.length === 0 ? (
          <EmptyState title="Keine Insolvenzverfahren" description="Aktuell sind keine Insolvenzen erfasst." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 text-left">Kunde</th>
                  <th className="text-left">Verwalter</th>
                  <th className="text-left">Aktenzeichen</th>
                  <th className="text-right">Forderung</th>
                  <th className="text-right">Quote</th>
                  <th className="text-left">Frist</th>
                  <th className="text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {insol.map((r, i) => (
                  <tr key={r.id} className={i % 2 ? 'bg-muted/20' : ''}>
                    <td className="py-2 font-medium">{r.customer_name ?? '—'}</td>
                    <td>{r.administrator_name ?? '—'}</td>
                    <td className="font-mono text-xs">{r.file_number ?? '—'}</td>
                    <td className="text-right">{fmt(r.claim_amount)}</td>
                    <td className="text-right">{r.quota_pct != null ? `${r.quota_pct} %` : '—'}</td>
                    <td>{date(r.deadline_at)}</td>
                    <td><Badge variant="secondary">{r.status ?? '—'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      <AlertDialog open={!!delTarget} onOpenChange={(v) => !v && setDelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rechtsfall löschen?</AlertDialogTitle>
            <AlertDialogDescription>
              Der Fall <strong>{delTarget?.customer_name ?? ''}</strong> ({KIND_LABEL[delTarget?.kind] ?? delTarget?.kind}) wird unwiderruflich gelöscht.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); confirmDelete(); }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Endgültig löschen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
