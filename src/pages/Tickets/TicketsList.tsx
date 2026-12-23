import { TenantBadge } from '@/components/TenantBadge';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Ticket, Search, ArrowRight, Loader2, Plus, RefreshCw, Inbox, X, Trash2, AlertTriangle, Flame, Pause, CalendarCheck, CheckCircle2, Layers, Bot, Film, Landmark } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import EscBookings from '@/pages/ESC/Bookings';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { PageHeader } from '@/components/infinity/PageHeader';
import { EmptyState } from '@/components/infinity/EmptyState';
import { SkeletonTable } from '@/components/infinity/Skeleton';
import { StatusBadge as InfinityStatusBadge } from '@/components/infinity/StatusBadge';
import { isMediaPaketTicket, classifyTickets, type TicketKind } from '@/lib/ticketKind';
import { useFinancePermissions } from '@/hooks/useFinancePermissions';


interface OfferInfo { offer_number: string; status: string | null }

function offerStatusColor(s: string | null) {
  const v = (s || '').toLowerCase();
  if (v.includes('angenommen') || v.includes('accepted')) return 'border-emerald-500/40 text-emerald-400';
  if (v.includes('abgelehnt') || v.includes('declined')) return 'border-red-500/40 text-red-400';
  if (v.includes('versendet') || v.includes('sent')) return 'border-blue-500/40 text-blue-400';
  if (v.includes('entwurf') || v.includes('draft')) return 'border-muted-foreground/40 text-muted-foreground';
  return 'border-amber-500/40 text-amber-400';
}


interface TicketRow {
  id: string;
  case_number?: string | null;
  external_ticket_id: string | null;
  source_system: string | null;
  customer_name: string | null;
  company_name: string | null;
  order_number: string | null;
  device_name: string | null;
  serial_number: string | null;
  category: string | null;
  auto_category: string | null;
  title: string | null;
  status: string;
  priority: string;
  department: string;
  last_synced_at: string | null;
  created_at: string;
  sla_status: string | null;
  escalation_count: number | null;
  assigned_to: string | null;
  due_at: string | null;
  customer_email?: string | null;
  subject?: string | null;
  repair_order_id?: string | null;
  merged_into_ticket_id?: string | null;
  last_agent_reply_at?: string | null;
}

function slaBadge(s: string | null) {
  if (!s || s === 'ok') return null;
  const map: Record<string, string> = {
    warning: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    warn_response: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    warn_progress: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    breach: 'bg-red-500/15 text-red-400 border-red-500/30',
  };
  const label = s === 'breach' ? 'SLA ⚠' : 'SLA ⏱';
  return <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded border ${map[s] || ''}`}>{label}</span>;
}

const STATUS_OPTIONS = ['open', 'in-progress', 'wartet_Kunde', 'offen', 'in_bearbeitung', 'wartet_kunde', 'queue', 'gelöst', 'geschlossen'];
const PRIORITY_OPTIONS = ['niedrig', 'normal', 'hoch', 'kritisch'];
const DEPARTMENT_OPTIONS = ['service', 'technik', 'finance', 'tourenplanung', 'lieferung', 'abholung', 'austausch'];
const CATEGORY_OPTIONS = ['Reklamation', 'Reparatur', 'Wartung', 'Installation', 'Schulung', 'Beratung', 'Ersatzteil', 'Rückgabe', 'Finance', 'Sonstiges'];

function statusColor(s: string) {
  switch (s) {
    case 'open':
    case 'offen': return 'bg-blue-500/15 text-blue-400 border-blue-500/30';
    case 'in-progress':
    case 'in_bearbeitung': return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
    case 'wartet_Kunde':
    case 'wartet_kunde': return 'bg-purple-500/15 text-purple-400 border-purple-500/30';
    case 'gelöst': return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'queue': return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'geschlossen': return 'bg-muted text-muted-foreground border-border';
    default: return 'bg-muted text-muted-foreground border-border';
  }
}
function priorityColor(p: string) {
  switch (p) {
    case 'kritisch': return 'bg-red-500/15 text-red-400 border-red-500/30';
    case 'hoch': return 'bg-orange-500/15 text-orange-400 border-orange-500/30';
    case 'normal': return 'bg-muted text-muted-foreground border-border';
    case 'niedrig': return 'bg-muted text-muted-foreground border-border';
    default: return 'bg-muted text-muted-foreground border-border';
  }
}

const LIST_STATE_KEY = 'alixwork.tickets.listState';

export default function TicketsList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [loading, setLoading] = useState(true);
  const saved = useMemo(() => {
    try { return JSON.parse(sessionStorage.getItem(LIST_STATE_KEY) || 'null'); } catch { return null; }
  }, []);
  const [search, setSearch] = useState<string>(saved?.search ?? '');
  const [statusF, setStatusF] = useState<string>(saved?.statusF ?? 'all');
  const [prioF, setPrioF] = useState<string>(saved?.prioF ?? 'all');
  const [deptF, setDeptF] = useState<string>(saved?.deptF ?? 'all');
  const [sourceF, setSourceF] = useState<string>(saved?.sourceF ?? 'all');
  const [catF, setCatF] = useState<string>(saved?.catF ?? 'all');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [nt, setNt] = useState({
    title: '', description: '', customer_name: '', company_name: '',
    customer_email: '', customer_phone: '', order_number: '',
    device_name: '', serial_number: '',
    priority: 'normal', department: 'service', category: '',
  });

  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [offersByCase, setOffersByCase] = useState<Record<string, OfferInfo>>({});
  const [lastReply, setLastReply] = useState<Record<string, { sender: string | null; at: string }>>({});
  const { isSuperAdmin } = useFinancePermissions();

  async function updateCategory(id: string, category: string | null) {
    const { error } = await supabase.from('tickets').update({ category }).eq('id', id);
    if (error) { toast.error(error.message); return; }
    setRows(prev => prev.map(r => r.id === id ? { ...r, category } : r));
    toast.success('Kategorie aktualisiert');
  }

  async function deleteTicket(id: string) {
    if (!isSuperAdmin) { toast.error('Nur Super Admin darf Tickets löschen'); return; }
    if (!window.confirm('Ticket wirklich unwiderruflich löschen?')) return;
    const { error } = await supabase.from('tickets').delete().eq('id', id);
    if (error) { toast.error(error.message); return; }
    setRows(prev => prev.filter(r => r.id !== id));
    toast.success('Ticket gelöscht');
  }

  // ---- Mehrfachauswahl (nur Super Admin) ----
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const toggleOne = (id: string) =>
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const toggleAll = (ids: string[], checked: boolean) =>
    setSelected(prev => checked ? Array.from(new Set([...prev, ...ids])) : prev.filter(x => !ids.includes(x)));

  async function bulkClose() {
    if (!isSuperAdmin || selected.length === 0) return;
    setBulkBusy(true);
    const { error } = await supabase
      .from('tickets')
      .update({ status: 'geschlossen' })
      .in('id', selected);
    setBulkBusy(false);
    if (error) { toast.error(error.message); return; }
    setRows(prev => prev.map(r => selected.includes(r.id) ? { ...r, status: 'geschlossen' } : r));
    toast.success(`${selected.length} Ticket(s) geschlossen`);
    setSelected([]);
  }

  async function assignDept(ids: string[], dept: string) {
    if (ids.length === 0) return;
    setBulkBusy(true);
    const { error } = await supabase.from('tickets').update({ department: dept }).in('id', ids);
    setBulkBusy(false);
    if (error) { toast.error(error.message); return; }
    setRows(prev => prev.map(r => ids.includes(r.id) ? { ...r, department: dept } : r));
    toast.success(dept === 'finance'
      ? `${ids.length} Ticket(s) an die Buchhaltung übergeben`
      : `${ids.length} Ticket(s) zurück an den Service`);
    setSelected(prev => prev.filter(id => !ids.includes(id)));
  }

  async function bulkQueue(toQueue: boolean) {
    if (!isSuperAdmin || selected.length === 0) return;
    const next = toQueue ? 'queue' : 'offen';
    setBulkBusy(true);
    const { error } = await supabase.from('tickets').update({ status: next }).in('id', selected);
    setBulkBusy(false);
    if (error) { toast.error(error.message); return; }
    setRows(prev => prev.map(r => selected.includes(r.id) ? { ...r, status: next } : r));
    toast.success(toQueue
      ? `${selected.length} Ticket(s) in die Queue verschoben`
      : `${selected.length} Ticket(s) aus der Queue geholt`);
    setSelected([]);
  }

  async function bulkDelete() {
    if (!isSuperAdmin || selected.length === 0) return;
    if (!window.confirm(`${selected.length} Ticket(s) wirklich unwiderruflich löschen?`)) return;
    setBulkBusy(true);
    const { error } = await supabase.from('tickets').delete().in('id', selected);
    setBulkBusy(false);
    if (error) { toast.error(error.message); return; }
    setRows(prev => prev.filter(r => !selected.includes(r.id)));
    toast.success(`${selected.length} Ticket(s) gelöscht`);
    setSelected([]);
  }

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setCurrentUserId(data.user?.id ?? null));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const TICKET_COLS = 'id, external_ticket_id, case_number, source_system, customer_name, company_name, order_number, device_name, serial_number, category, auto_category, title, status, priority, department, last_synced_at, created_at, sla_status, escalation_count, assigned_to, due_at, customer_email, subject, repair_order_id, merged_into_ticket_id, last_agent_reply_at';
    const fetchTickets = (limit: number) => {
      let q: any = supabase
        .from('tickets')
        .select(TICKET_COLS)
        .order('created_at', { ascending: false })
        .limit(limit);
      // Ticket source_system identifies an intake channel, not a Zoho tenant.
      // Existing server-side policies remain responsible for access scope.
      return q;
    };
    (async () => {
      setLoading(true);
      // Schnelle erste Anzeige, danach im Hintergrund vollständig nachladen
      const { data, error } = await fetchTickets(200);
      if (cancelled) return;
      if (error) console.error(error);
      setRows((data as TicketRow[]) || []);
      setLoading(false);
      if (error || (data?.length ?? 0) < 200) return;
      // Alle Tickets seitenweise laden – ohne Obergrenze, damit auch ältere sichtbar bleiben
      const all: TicketRow[] = [];
      for (let from = 0; ; from += 1000) {
        let q: any = supabase.from('tickets').select(TICKET_COLS)
          .order('created_at', { ascending: false }).range(from, from + 999);
        const { data: page, error: pageErr } = await q;
        if (cancelled) return;
        if (pageErr) { console.error(pageErr); break; }
        all.push(...((page as TicketRow[]) || []));
        if ((page?.length ?? 0) < 1000) break;
      }
      if (all.length) setRows(all);
    })();
    return () => { cancelled = true; };
  }, []);



  // Letzte Antwort je Ticket laden
  useEffect(() => {
    const ids = rows.map(r => r.id);
    if (!ids.length) { setLastReply({}); return; }
    let cancelled = false;
    (async () => {
      const map: Record<string, { sender: string | null; at: string }> = {};
      for (let i = 0; i < ids.length; i += 300) {
        const chunk = ids.slice(i, i + 300);
        const { data, error } = await supabase
          .from('ticket_messages')
          .select('ticket_id, sender_type, created_at, is_internal')
          .in('ticket_id', chunk)
          .or('is_internal.is.null,is_internal.eq.false')
          .order('created_at', { ascending: false });
        if (cancelled || error || !data) continue;
        for (const m of data as any[]) {
          if (!map[m.ticket_id]) map[m.ticket_id] = { sender: m.sender_type, at: m.created_at };
        }
      }
      if (!cancelled) setLastReply(map);
    })();
    return () => { cancelled = true; };
  }, [rows]);

  // Angebote je Vorgangsnummer laden (neuestes Angebot pro Vorgang)
  useEffect(() => {
    const caseNumbers = Array.from(new Set(rows.map(r => (r as any).case_number).filter(Boolean))) as string[];
    if (!caseNumbers.length) { setOffersByCase({}); return; }
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('offers')
        .select('offer_number, status, case_number, created_at')
        .in('case_number', caseNumbers)
        .order('created_at', { ascending: false });
      if (cancelled || error || !data) return;
      const map: Record<string, OfferInfo> = {};
      for (const o of data as any[]) {
        if (o.case_number && !map[o.case_number]) {
          map[o.case_number] = { offer_number: o.offer_number, status: o.status };
        }
      }
      setOffersByCase(map);
    })();
    return () => { cancelled = true; };
  }, [rows]);

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // URL-basierte Filter (aus Dashboard verlinkt)
  const urlSla = searchParams.get('sla'); // warning | breach
  const urlEscalated = searchParams.get('escalated') === '1';
  const urlMine = searchParams.get('mine') === '1';
  const urlDue = searchParams.get('due'); // today | overdue
  const hasUrlFilters = !!(urlSla || urlEscalated || urlMine || urlDue);

  const clearUrlFilters = () => {
    const next = new URLSearchParams(searchParams);
    ['sla', 'escalated', 'mine', 'due'].forEach(k => next.delete(k));
    setSearchParams(next, { replace: true });
  };
  const removeUrlFilter = (key: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
    return rows.filter(r => {
      if (statusF !== 'all' && r.status !== statusF) return false;
      if (prioF !== 'all' && r.priority !== prioF) return false;
      if (deptF !== 'all' && r.department !== deptF) return false;
      if (sourceF !== 'all' && r.source_system !== sourceF) return false;
      if (catF !== 'all') {
        const c = r.category || r.auto_category || '__none__';
        if (catF === '__none__' ? (r.category || r.auto_category) : c !== catF) return false;
      }
      if (urlSla === 'warning' && !(r.sla_status && r.sla_status.startsWith('warn'))) return false;
      if (urlSla === 'breach' && r.sla_status !== 'breach') return false;
      if (urlEscalated && (r.escalation_count || 0) <= 0) return false;
      if (urlMine && (!currentUserId || r.assigned_to !== currentUserId)) return false;
      if (urlDue) {
        if (!r.due_at) return false;
        const t = new Date(r.due_at).getTime();
        if (urlDue === 'today' && !(t >= now - 24*3600_000 && t <= endOfToday.getTime())) return false;
        if (urlDue === 'overdue' && !(t < now)) return false;
      }
      if (!q) return true;
      const hay = [r.customer_name, r.company_name, r.order_number, r.device_name, r.serial_number, r.title, r.external_ticket_id, r.case_number, r.customer_email, r.subject, r.created_at ? new Date(r.created_at).toLocaleDateString('de-DE') : null]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, statusF, prioF, deptF, sourceF, catF, urlSla, urlEscalated, urlMine, urlDue, currentUserId]);

  const isClosed = (s: string) => s === 'geschlossen' || s === 'gelöst';
  const kinds = useMemo(() => classifyTickets(rows), [rows]);
  const kindOf = (r: TicketRow): TicketKind => kinds[r.id] || 'neu';
  const isFinanceTicket = (r: TicketRow) => /finance|buchhaltung/i.test(r.department || '');
  const isSpecial = (r: TicketRow) => isMediaPaketTicket(r) || isFinanceTicket(r);
  const financeRows = useMemo(() => filtered.filter(r => !isClosed(r.status) && isFinanceTicket(r)), [filtered]);
  const mediaRows = useMemo(() => filtered.filter(r => !isClosed(r.status) && !isFinanceTicket(r) && isMediaPaketTicket(r)), [filtered]);
  const kundeNeuRows = useMemo(() => filtered.filter(r => !isClosed(r.status) && !isSpecial(r) && kindOf(r) === 'neu'), [filtered, kinds]);
  const vorgangRows = useMemo(() => filtered.filter(r => !isClosed(r.status) && !isSpecial(r) && kindOf(r) === 'vorgang'), [filtered, kinds]);
  const autoRows = useMemo(() => filtered.filter(r => !isClosed(r.status) && !isSpecial(r) && kindOf(r) === 'auto'), [filtered, kinds]);
  const isQueued = (s: string) => s === 'queue';
  const queueRows = useMemo(() => filtered.filter(r => isQueued(r.status)), [filtered]);
  const openRows = useMemo(() => filtered.filter(r => !isClosed(r.status) && !isQueued(r.status) && !isSpecial(r) && kindOf(r) !== 'auto'), [filtered, kinds]);
  const closedRows = useMemo(() => filtered.filter(r => isClosed(r.status)), [filtered]);
  const wartungRows = useMemo(
    () => filtered.filter(r => (r.category || r.auto_category || '').toLowerCase() === 'wartung'),
    [filtered],
  );
  const reklamationRows = useMemo(
    () => filtered.filter(r => (r.category || r.auto_category || '').toLowerCase() === 'reklamation'),
    [filtered],
  );
  const neueRows = useMemo(
    () => filtered.filter(r => !isClosed(r.status) && !isSpecial(r) && kindOf(r) !== 'auto' && ['offen', 'open', 'neu', 'Neu'].includes(r.status)),
    [filtered, kinds],
  );
  const overdueRows = useMemo(() => {
    const now = Date.now();
    return filtered.filter(r => !isClosed(r.status) && !isQueued(r.status) && r.due_at && new Date(r.due_at).getTime() < now);
  }, [filtered]);
  const escalatedRows = useMemo(
    () => filtered.filter(r => !isClosed(r.status) && !isQueued(r.status) && (r.escalation_count || 0) > 0),
    [filtered],
  );
  const wartetKundeRows = useMemo(
    () => filtered.filter(r => ['wartet_kunde', 'wartet_Kunde'].includes(r.status)),
    [filtered],
  );

  type TabKey = 'finance' | 'media' | 'kunde_neu' | 'vorgang' | 'auto' | 'all' | 'open' | 'queue' | 'closed' | 'wartung' | 'reklamation' | 'neu' | 'overdue' | 'escalated' | 'wartet' | 'bookings';
  const initialTab: TabKey = (() => {
    const s = searchParams.get('status');
    const d = searchParams.get('due');
    if (searchParams.get('escalated') === '1') return 'escalated';
    if (d === 'overdue') return 'overdue';
    if (s === 'Neu' || s === 'neu' || s === 'offen' || s === 'open') return 'neu';
    if (s && s.toLowerCase().startsWith('warten')) return 'wartet';
    if (searchParams.get('view') === 'bookings') return 'bookings';
    return 'kunde_neu';
  })();
  const [tab, setTab] = useState<TabKey>(
    saved?.tab && !searchParams.toString() ? saved.tab : initialTab,
  );
  // Reiterwechsel sofort anzeigen; die (ggf. sehr lange) Liste folgt unterbrechbar.
  const shownTab = useDeferredValue(tab);

  // Ansicht (Reiter, Filter, Suche) für die Rückkehr aus dem Ticket merken
  useEffect(() => {
    try {
      const prev = JSON.parse(sessionStorage.getItem(LIST_STATE_KEY) || '{}');
      sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify({ ...prev, tab, search, statusF, prioF, deptF, sourceF, catF }));
    } catch { /* ignore */ }
  }, [tab, search, statusF, prioF, deptF, sourceF, catF]);

  // Scrollposition nach dem Laden wiederherstellen
  const [scrollRestored, setScrollRestored] = useState(false);
  useEffect(() => {
    if (loading || scrollRestored) return;
    setScrollRestored(true);
    const y = Number(saved?.scrollY || 0);
    if (!y) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = y;
    }));
  }, [loading, scrollRestored, saved]);

  const openTicket = (id: string, e?: React.MouseEvent) => {
    if (e && (e.ctrlKey || e.metaKey || e.button === 1)) {
      window.open(`/tickets/${id}`, '_blank', 'noopener');
      return;
    }
    try {
      const prev = JSON.parse(sessionStorage.getItem(LIST_STATE_KEY) || '{}');
      const main = document.querySelector('main');
      sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify({ ...prev, scrollY: main?.scrollTop ?? 0 }));
    } catch { /* ignore */ }
    navigate(`/tickets/${id}`);
  };


  const sources = useMemo(() => Array.from(new Set(rows.map(r => r.source_system).filter(Boolean))) as string[], [rows]);
  const categories = useMemo(() => {
    const set = new Set<string>();
    rows.forEach(r => {
      const c = (r.category || r.auto_category || '').trim();
      if (c) set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'de'));
  }, [rows]);
  const hasUncategorized = useMemo(() => rows.some(r => !r.category && !r.auto_category), [rows]);

  const openCreateDialog = () => {
    setCreateOpen(true);
  };

  const closeCreateDialog = () => {
    if (!creating) setCreateOpen(false);
  };



  async function createTicket() {
    if (!nt.title.trim()) { toast.error('Titel ist erforderlich'); return; }
    setCreating(true);
    const clean = <T extends Record<string, any>>(obj: T) => {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string') {
          const t = v.trim();
          out[k] = t === '' ? null : t;
        } else {
          out[k] = v;
        }
      }
      return out;
    };
    const payload = {
      ...clean(nt),
      title: nt.title.trim(),
      source_system: 'alixwork',
      status: 'offen',
      customer_visible_status: 'Ticket eingegangen',
      priority: nt.priority || 'normal',
      department: nt.department || 'service',
    };
    const { data, error } = await supabase
      .from('tickets')
      .insert(payload)
      .select('id')
      .single();
    setCreating(false);
    if (error) { toast.error(error.message); return; }
    toast.success('Ticket erstellt');
    setCreateOpen(false);
    setNt({ title: '', description: '', customer_name: '', company_name: '', customer_email: '', customer_phone: '', order_number: '', device_name: '', serial_number: '', priority: 'normal', department: 'service', category: '' });
    if (data?.id) navigate(`/tickets/${data.id}`);
  }

  return (
    <>
      <div className="p-6 lg:p-8 animate-fade-in">
      <PageHeader
        title="Tickets"
        subtitle="Service-, Technik- und Finance-Tickets aus allen Quellen"
        icon={Ticket}
        meta={
          <>
            <InfinityStatusBadge kind={loading ? 'progress' : 'done'} label={loading ? 'Lädt' : `${filtered.length}`} pulse={!loading} />
          </>
        }
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/tickets/sync"><RefreshCw className="w-4 h-4 mr-2" />Synchronisation</Link>
            </Button>
            <Button
              size="sm"
              type="button"
              onClick={openCreateDialog}
              className="bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-semibold border-0"
            >
              <Plus className="w-4 h-4 mr-1" /> Neues Ticket
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={openCreateDialog}
          className="bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-semibold border-0"
        >
          <Plus className="w-4 h-4 mr-2" /> Neues Ticket erstellen
        </Button>
        <Button variant="outline" asChild>
          <Link to="/tickets/sync"><RefreshCw className="w-4 h-4 mr-2" />Synchronisation</Link>
        </Button>
      </div>

      <div className="rounded-xl border border-border bg-card p-4 mb-4 grid gap-3 md:grid-cols-5">

        <div className="relative md:col-span-2">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Suche Kunde, E-Mail, Ticket-Nr., Gerät, Auftragsnr., Datum..." className="pl-9" />
        </div>
        <Select value={statusF} onValueChange={setStatusF}>
          <SelectTrigger><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Status</SelectItem>
            {STATUS_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={prioF} onValueChange={setPrioF}>
          <SelectTrigger><SelectValue placeholder="Priorität" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Prioritäten</SelectItem>
            {PRIORITY_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={deptF} onValueChange={setDeptF}>
          <SelectTrigger><SelectValue placeholder="Abteilung" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Abteilungen</SelectItem>
            {DEPARTMENT_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={sourceF} onValueChange={setSourceF}>
          <SelectTrigger><SelectValue placeholder="Quelle" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Quellen</SelectItem>
            {sources.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={catF} onValueChange={setCatF}>
          <SelectTrigger><SelectValue placeholder="Kategorie" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Kategorien</SelectItem>
            {hasUncategorized && <SelectItem value="__none__">Ohne Kategorie</SelectItem>}
            {categories.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {hasUrlFilters && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Aktive Filter:</span>
          {urlSla === 'warning' && (
            <button onClick={() => removeUrlFilter('sla')} className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20">
              SLA-Warnung <X className="w-3 h-3" />
            </button>
          )}
          {urlSla === 'breach' && (
            <button onClick={() => removeUrlFilter('sla')} className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20">
              SLA-Verletzung <X className="w-3 h-3" />
            </button>
          )}
          {urlEscalated && (
            <button onClick={() => removeUrlFilter('escalated')} className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-orange-500/40 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20">
              Eskaliert <X className="w-3 h-3" />
            </button>
          )}
          {urlMine && (
            <button onClick={() => removeUrlFilter('mine')} className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20">
              Mir zugewiesen <X className="w-3 h-3" />
            </button>
          )}
          {urlDue === 'today' && (
            <button onClick={() => removeUrlFilter('due')} className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-blue-500/40 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20">
              Fällig heute <X className="w-3 h-3" />
            </button>
          )}
          {urlDue === 'overdue' && (
            <button onClick={() => removeUrlFilter('due')} className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20">
              Überfällig <X className="w-3 h-3" />
            </button>
          )}
          <button onClick={clearUrlFilters} className="ml-1 text-muted-foreground hover:text-foreground underline">Alle löschen</button>
        </div>
      )}



      <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)}>
        <TabsList className="mb-3 flex-wrap h-auto">
          <TabsTrigger value="kunde_neu"><Inbox className="w-3.5 h-3.5 mr-1 text-primary" />Neue Kundenanfragen ({kundeNeuRows.length})</TabsTrigger>
          <TabsTrigger value="vorgang"><Layers className="w-3.5 h-3.5 mr-1" />Bestehende Vorgänge ({vorgangRows.length})</TabsTrigger>
          <TabsTrigger value="finance"><Landmark className="w-3.5 h-3.5 mr-1 text-primary" />Buchhaltung ({financeRows.length})</TabsTrigger>
          <TabsTrigger value="media"><Film className="w-3.5 h-3.5 mr-1 text-primary" />Media Paket ({mediaRows.length})</TabsTrigger>
          <TabsTrigger value="auto"><Bot className="w-3.5 h-3.5 mr-1" />Automatische Meldungen ({autoRows.length})</TabsTrigger>
          <TabsTrigger value="all">Alle ({filtered.length})</TabsTrigger>
          <TabsTrigger value="open">Offene ({openRows.length})</TabsTrigger>
          <TabsTrigger value="queue"><Layers className="w-3.5 h-3.5 mr-1 text-sky-400" />Queue ({queueRows.length})</TabsTrigger>
          <TabsTrigger value="neu"><Inbox className="w-3.5 h-3.5 mr-1" />Neue / Eingang ({neueRows.length})</TabsTrigger>
          <TabsTrigger value="overdue"><AlertTriangle className="w-3.5 h-3.5 mr-1 text-red-400" />Überfällig ({overdueRows.length})</TabsTrigger>
          <TabsTrigger value="escalated"><Flame className="w-3.5 h-3.5 mr-1 text-orange-400" />Eskaliert ({escalatedRows.length})</TabsTrigger>
          <TabsTrigger value="wartet"><Pause className="w-3.5 h-3.5 mr-1" />Warten auf Kunde ({wartetKundeRows.length})</TabsTrigger>
          <TabsTrigger value="wartung">Wartung ({wartungRows.length})</TabsTrigger>
          <TabsTrigger value="reklamation">Reklamation ({reklamationRows.length})</TabsTrigger>
          <TabsTrigger value="closed">Geschlossen ({closedRows.length})</TabsTrigger>
          <TabsTrigger value="bookings"><CalendarCheck className="w-3.5 h-3.5 mr-1" />Öffentliche Buchungen</TabsTrigger>
        </TabsList>

        <TabsContent value="bookings">
          <EscBookings />
        </TabsContent>

        {(['finance', 'media', 'kunde_neu', 'vorgang', 'auto', 'all', 'open', 'queue', 'closed', 'wartung', 'reklamation', 'neu', 'overdue', 'escalated', 'wartet'] as const).map((key) => {
          const list =
            key === 'finance' ? financeRows
              : key === 'media' ? mediaRows
              : key === 'kunde_neu' ? kundeNeuRows
              : key === 'vorgang' ? vorgangRows
              : key === 'auto' ? autoRows
              : key === 'all' ? filtered
              : key === 'open' ? openRows
              : key === 'queue' ? queueRows
              : key === 'closed' ? closedRows
              : key === 'wartung' ? wartungRows
              : key === 'reklamation' ? reklamationRows
              : key === 'neu' ? neueRows
              : key === 'overdue' ? overdueRows
              : key === 'escalated' ? escalatedRows
              : wartetKundeRows;
          const emptyTitle =
            key === 'finance' ? 'Keine offenen Buchhaltungs-Anfragen'
              : key === 'media' ? 'Keine offenen Media-Paket-Anfragen'
              : key === 'kunde_neu' ? 'Keine neuen Kundenanfragen'
              : key === 'vorgang' ? 'Keine offenen bestehenden Vorgänge'
              : key === 'auto' ? 'Keine automatischen Meldungen'
              : key === 'all' ? 'Keine Tickets'
              : key === 'open' ? 'Keine offenen Tickets'
              : key === 'queue' ? 'Keine Tickets in der Queue'
              : key === 'closed' ? 'Keine geschlossenen Tickets'
              : key === 'wartung' ? 'Keine Wartungs-Tickets'
              : key === 'reklamation' ? 'Keine Reklamations-Tickets'
              : key === 'neu' ? 'Keine neuen Tickets im Eingang'
              : key === 'overdue' ? 'Keine überfälligen Tickets'
              : key === 'escalated' ? 'Keine eskalierten Tickets'
              : 'Keine Tickets warten auf Kundenrückmeldung';
          return (
            <TabsContent key={key} value={key}>
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                {loading || key !== shownTab ? (
                  <div className="p-4"><SkeletonTable rows={8} cols={9} /></div>
                ) : list.length === 0 ? (
                  <div className="p-8">
                    <EmptyState
                      compact
                      icon={Inbox}
                      title={emptyTitle}
                      description="Passe die Filter an oder erstelle ein neues Ticket."
                      action={key === 'open' ? { label: 'Neues Ticket', icon: Plus, onClick: openCreateDialog } : undefined}
                    />
                  </div>

                ) : (
                  <>
                  {isSuperAdmin && selected.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-4 py-2">
                      <span className="text-sm text-muted-foreground">{selected.length} ausgewählt</span>
                      <Button size="sm" variant="outline" disabled={bulkBusy} onClick={bulkClose}>
                        {bulkBusy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
                        Schließen
                      </Button>
                      <Button size="sm" variant="outline" disabled={bulkBusy}
                        onClick={() => assignDept(selected, key === 'finance' ? 'service' : 'finance')}>
                        <Landmark className="w-3.5 h-3.5 mr-1" /> {key === 'finance' ? 'Zurück an Service' : 'An Buchhaltung'}
                      </Button>
                      {key === 'queue' ? (
                        <Button size="sm" variant="outline" disabled={bulkBusy} onClick={() => bulkQueue(false)}>
                          <ArrowRight className="w-3.5 h-3.5 mr-1" /> Aus Queue holen
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={bulkBusy}
                          className="text-sky-300 border-sky-500/40 hover:bg-sky-500/10"
                          onClick={() => bulkQueue(true)}
                        >
                          <Layers className="w-3.5 h-3.5 mr-1" /> In Queue verschieben
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={bulkBusy}
                        className="text-red-400 border-red-500/40 hover:bg-red-500/10"
                        onClick={bulkDelete}
                      >
                        <Trash2 className="w-3.5 h-3.5 mr-1" /> Löschen
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Auswahl aufheben</Button>
                    </div>
                  )}
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {isSuperAdmin && (
                          <TableHead className="w-10">
                            <Checkbox
                              checked={list.length > 0 && list.every(r => selected.includes(r.id))}
                              onCheckedChange={(v) => toggleAll(list.map(r => r.id), !!v)}
                              aria-label="Alle auswählen"
                            />
                          </TableHead>
                        )}
                        <TableHead>Datum</TableHead>
                        <TableHead>Letzte Antwort</TableHead>
                        <TableHead>Kunde</TableHead>
                        <TableHead>Kategorie</TableHead>
                        <TableHead>Ticket</TableHead>
                        <TableHead>Vorgang</TableHead>
                        <TableHead>Angebot</TableHead>
                        <TableHead>Gerät</TableHead>
                        <TableHead>Seriennr.</TableHead>
                        <TableHead>Abteilung</TableHead>
                        <TableHead>Priorität</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Letzter Sync</TableHead>
                        <TableHead className="text-right">Aktion</TableHead>
                      </TableRow>

                    </TableHeader>
                    <TableBody>
                      {list.map(r => (
                        <TableRow
                          key={r.id}
                          onClick={(e) => openTicket(r.id, e)}
                          onAuxClick={(e) => { if (e.button === 1) openTicket(r.id, e); }}
                          className="cursor-pointer hover:bg-muted/40"
                        >
                          {isSuperAdmin && (
                            <TableCell onClick={(e) => e.stopPropagation()}>
                              <Checkbox
                                checked={selected.includes(r.id)}
                                onCheckedChange={() => toggleOne(r.id)}
                                aria-label="Ticket auswählen"
                              />
                            </TableCell>
                          )}
                          <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                            {r.created_at ? new Date(r.created_at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {(() => {
                              const lr = lastReply[r.id];
                              const answered = !!lr && (lr.sender === 'agent' || lr.sender === 'department');
                              return (
                                <div className="flex flex-col gap-0.5">
                                  <Badge
                                    variant="outline"
                                    className={answered
                                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                      : 'bg-red-500/15 text-red-400 border-red-500/30'}
                                  >
                                    {answered ? 'Warte auf Kunden' : 'Warte auf Agent'}
                                  </Badge>
                                  <span className="text-[10px] text-muted-foreground">
                                    {lr ? new Date(lr.at).toLocaleString('de-DE') : 'Keine Antwort'}
                                  </span>
                                </div>
                              );
                            })()}
                          </TableCell>
                          <TableCell>
                            <div className="text-sm">{r.customer_name || '—'}</div>
                            <div className="text-xs text-muted-foreground">{r.company_name || ''}</div>
                          </TableCell>
                          <TableCell className="text-sm" onClick={(e) => e.stopPropagation()}>

                            <div className="relative min-w-40">
                              <select
                                value={r.category || ''}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => updateCategory(r.id, e.target.value || null)}
                                className="h-8 w-full rounded-md border border-input bg-background px-2 pr-7 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                                title="Kategorie zuweisen"
                              >
                                <option value="">{r.auto_category ? `Auto: ${r.auto_category}` : 'Kategorie wählen'}</option>
                                {CATEGORY_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
                              </select>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="font-medium text-foreground">
                              {r.title || r.external_ticket_id || r.id.slice(0, 8)}
                              <TenantBadge source={r.source_system} className="ml-2 align-middle" />
                              {slaBadge(r.sla_status)}
                              {(r.escalation_count || 0) > 0 && (
                                <span className="ml-1 text-[10px] text-red-400">·{r.escalation_count}×esk.</span>
                              )}
                            </div>

                            <div className="text-xs text-muted-foreground">
                              {r.external_ticket_id || r.source_system}
                              {(r as any).case_number && <span className="ml-2 text-primary">Vorgang {(r as any).case_number}</span>}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs font-mono whitespace-nowrap">
                            {(r as any).case_number
                              ? <Badge variant="outline" className="border-primary/40 text-primary">{(r as any).case_number}</Badge>
                              : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className="text-sm whitespace-nowrap">
                            {(() => {
                              const cn = (r as any).case_number as string | null;
                              const off = cn ? offersByCase[cn] : undefined;
                              if (!off) return <span className="text-muted-foreground text-xs">Kein Angebot</span>;
                              return (
                                <div className="flex flex-col gap-0.5">
                                  <span className="font-mono text-xs text-primary">{off.offer_number}</span>
                                  <Badge variant="outline" className={offerStatusColor(off.status)}>
                                    {off.status || 'offen'}
                                  </Badge>
                                </div>
                              );
                            })()}
                          </TableCell>
                          <TableCell className="text-sm">{r.device_name || '—'}</TableCell>
                          <TableCell className="text-sm font-mono">{r.serial_number || '—'}</TableCell>
                          <TableCell><Badge variant="outline">{r.department}</Badge></TableCell>
                          <TableCell><Badge variant="outline" className={priorityColor(r.priority)}>{r.priority}</Badge></TableCell>
                          <TableCell><Badge variant="outline" className={statusColor(r.status)}>{r.status}</Badge></TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {r.last_synced_at ? new Date(r.last_synced_at).toLocaleString('de-DE') : '—'}
                          </TableCell>
                          <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1">
                              <Button size="sm" variant="outline" asChild>
                                <Link to={`/tickets/${r.id}`}>Details <ArrowRight className="w-3 h-3 ml-1" /></Link>
                              </Button>
                              {!isFinanceTicket(r) && (
                                <Button size="sm" variant="outline" disabled={bulkBusy}
                                  onClick={() => assignDept([r.id], 'finance')}
                                  title="An Buchhaltung übergeben">
                                  <Landmark className="w-3 h-3" />
                                </Button>
                              )}
                              {isSuperAdmin && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-red-400 border-red-500/40 hover:bg-red-500/10"
                                  onClick={() => deleteTicket(r.id)}
                                  title="Ticket löschen (Super Admin)"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  </>

                )}
              </div>
            </TabsContent>
          );
        })}
      </Tabs>

      {createOpen && (
        <div
          className="fixed inset-0 z-[9000] flex items-center justify-center overflow-y-auto bg-background/85 p-4 backdrop-blur-sm sm:p-6"
          role="presentation"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-ticket-title"
            aria-describedby="create-ticket-description"
            className="relative my-auto grid w-[calc(100dvw-2rem)] max-w-2xl max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto rounded-md border bg-background p-6 shadow-lg"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Schließen"
              onClick={closeCreateDialog}
              disabled={creating}
              className="absolute right-4 top-4 rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="flex flex-col space-y-1.5 text-center sm:text-left">
              <h2 id="create-ticket-title" className="text-lg font-semibold leading-none tracking-tight">
                Neues Ticket erstellen
              </h2>
              <p id="create-ticket-description" className="sr-only">
                Formular zum manuellen Erfassen eines neuen Service-, Technik- oder Finance-Tickets.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label className="text-xs">Kategorie</Label>
              <select
                value={nt.category}
                onChange={e => setNt({ ...nt, category: e.target.value })}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              >
                <option value="">— keine —</option>
                {CATEGORY_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="md:col-span-2">
              <Label className="text-xs">Titel *</Label>
              <Input value={nt.title} onChange={e => setNt({ ...nt, title: e.target.value })} placeholder="Kurze Zusammenfassung" />
            </div>
            <div className="md:col-span-2">
              <Label className="text-xs">Beschreibung</Label>
              <Textarea rows={4} value={nt.description} onChange={e => setNt({ ...nt, description: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Kunde</Label>
              <Input value={nt.customer_name} onChange={e => setNt({ ...nt, customer_name: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Firma</Label>
              <Input value={nt.company_name} onChange={e => setNt({ ...nt, company_name: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">E-Mail</Label>
              <Input type="email" value={nt.customer_email} onChange={e => setNt({ ...nt, customer_email: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Telefon</Label>
              <Input value={nt.customer_phone} onChange={e => setNt({ ...nt, customer_phone: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Auftragsnr.</Label>
              <Input value={nt.order_number} onChange={e => setNt({ ...nt, order_number: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Gerät</Label>
              <Input value={nt.device_name} onChange={e => setNt({ ...nt, device_name: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Seriennummer</Label>
              <Input value={nt.serial_number} onChange={e => setNt({ ...nt, serial_number: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Abteilung</Label>
              <select
                value={nt.department}
                onChange={e => setNt({ ...nt, department: e.target.value })}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              >
                {DEPARTMENT_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <Label className="text-xs">Priorität</Label>
              <select
                value={nt.priority}
                onChange={e => setNt({ ...nt, priority: e.target.value })}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              >
                {PRIORITY_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={closeCreateDialog} disabled={creating}>Abbrechen</Button>
            <Button onClick={createTicket} disabled={creating}>
              {creating ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
              Ticket erstellen
            </Button>
            </div>
          </section>
        </div>
      )}

    </div>
    </>
  );
}
