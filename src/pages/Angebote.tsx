import { Link, useNavigate } from 'react-router-dom';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '@/components/ui/command';
import { Check, ChevronsUpDown } from 'lucide-react';
import { matchesOfferSearch } from '@/lib/sales/offer-search';
import { offerSalesAdvisor } from '@/lib/sales/offer-advisor';
import { orderNumbersForOffer, signedOffersNeedingOrder } from '@/lib/sales/signed-offer-retry';
import { FileText, FilePlus, Trash2, Pencil, CheckCircle2, Link2, Copy, Download, ShieldCheck, ShieldX, Clock, Search, AlertTriangle, XCircle, Save } from 'lucide-react';

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/infinity/EmptyState';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { ViewToggle } from '@/components/ViewToggle';
import { useViewMode } from '@/hooks/useViewMode';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader } from '@/components/infinity/PageHeader';
import { InfinityStatusBadge } from '@/components/infinity/StatusBadge';
import { OfferCreatorChart } from '@/components/sales/OfferCreatorChart';
import { buildOfferPdfBase64 } from '@/lib/alix-sign-pdf';
import {
  listOffers,
  getOffer,
  deleteOffer as deleteOfferDb,
  duplicateOffer,
  updateOfferStatus,
  setOfferApproval,
  migrateLegacyOffersOnce,
  setOfferListNote,
  type OfferSnapshot,
} from '@/lib/offers-store';

function OfferNoteRow({ offerNumber, initial }: { offerNumber: string; initial: string }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const dirty = value !== initial;

  const save = async () => {
    setSaving(true);
    try {
      await setOfferListNote(offerNumber, value);
      toast.success('Notiz gespeichert');
    } catch (e: any) {
      toast.error(e?.message || 'Notiz konnte nicht gespeichert werden');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
        placeholder="Notiz zu diesem Angebot…"
        className="h-8 text-sm"
      />
      <Button
        variant="ghost"
        size="icon"
        onClick={save}
        disabled={saving || !dirty}
        title="Notiz speichern"
        className={dirty ? 'text-primary' : ''}
      >
        <Save className="h-4 w-4" />
      </Button>
    </div>
  );
}

const fmtMoney = (n: number) =>
  (n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

export default function Angebote() {
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const isSuperAdmin = hasRole('Super Admin') || hasRole('Admin');
  const [offers, setOffers] = useState<OfferSnapshot[]>([]);
  const [orderNumbers, setOrderNumbers] = useState<Set<string>>(new Set());
  const [orderCustomerNames, setOrderCustomerNames] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useViewMode();
  const [pageSize, setPageSize] = useState<'10' | '20' | '50' | 'all'>('20');
  const [creatorFilter, setCreatorFilter] = useState<string>('alle');
  const [advisorSelectOpen, setAdvisorSelectOpen] = useState(false);
  const [dateRange, setDateRange] = useState<'month' | '3months' | 'year' | 'all'>('all');
  const [orderFilter, setOrderFilter] = useState<'alle' | 'offen' | 'auftrag' | 'signed'>('offen');
  const [dealFilter, setDealFilter] = useState<'alle' | 'offen' | 'angenommen' | 'abgelehnt'>('alle');

  const [signLinkOpen, setSignLinkOpen] = useState(false);
  const [signLinkLoading, setSignLinkLoading] = useState(false);
  const [signLinkOffer, setSignLinkOffer] = useState<string | null>(null);
  const [signLinkUrl, setSignLinkUrl] = useState<string | null>(null);
  const [signLinkExpires, setSignLinkExpires] = useState<string | null>(null);
  const [signLinkError, setSignLinkError] = useState<string | null>(null);

  const [approvalOpen, setApprovalOpen] = useState(false);
  const [approvalOffer, setApprovalOffer] = useState<OfferSnapshot | null>(null);
  const [approvalNote, setApprovalNote] = useState('');
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [pendingPanelOpen, setPendingPanelOpen] = useState(false);
  const [selectedApprovals, setSelectedApprovals] = useState<Set<string>>(new Set());
  const [bulkApprovingBusy, setBulkApprovingBusy] = useState(false);

  // Markierung für Duplizieren
  const [selectedOffers, setSelectedOffers] = useState<Set<string>>(new Set());
  const [duplicating, setDuplicating] = useState(false);

  const pendingOffers = offers.filter(o => (o.approvalStatus || 'pending') === 'pending');
  const pendingCount = pendingOffers.length;

  // Gefilterte Angebote (Basis für Zeilen- und Kachel-Ansicht)
  const filteredOffers = (() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const rangeMs =
      dateRange === 'month' ? 30 * 86400000 :
      dateRange === '3months' ? 90 * 86400000 :
      dateRange === 'year' ? 365 * 86400000 : null;
    return offers.filter(o => {
      if (creatorFilter !== 'alle' && (offerSalesAdvisor(o) || 'Nicht angegeben') !== creatorFilter) return false;
      if (rangeMs !== null) {
        const d = o.offerDate ? new Date(o.offerDate).getTime() : 0;
        if (!d || now - d > rangeMs) return false;
      }
      if (orderFilter !== 'alle') {
        const hasOrder = orderNumbers.has((o.offerNumber || '').replace(/^ANG-/i, ''));
        const signed = o.status === 'signed' || o.status === 'order' || hasOrder;
        if (orderFilter === 'auftrag' && !hasOrder) return false;
        if (orderFilter === 'offen' && signed) return false;
        if (orderFilter === 'signed' && !signed) return false;
      }
      if (dealFilter !== 'alle') {
        const approval = (o.approvalStatus || 'pending');
        const hasOrder = orderNumbers.has((o.offerNumber || '').replace(/^ANG-/i, ''));
        const angenommen = approval === 'approved' || o.status === 'signed' || o.status === 'order' || hasOrder;
        const abgelehnt = approval === 'rejected';
        if (dealFilter === 'abgelehnt' && !abgelehnt) return false;
        if (dealFilter === 'angenommen' && !angenommen) return false;
        if (dealFilter === 'offen' && (angenommen || abgelehnt)) return false;
      }
      return matchesOfferSearch(o, q);
    });
  })();
  const visibleOffers = pageSize === 'all' ? filteredOffers : filteredOffers.slice(0, parseInt(pageSize, 10));

  const isSignedOffer = (o: typeof offers[number]) =>
    o.status === 'signed' || o.status === 'order' || orderNumbers.has((o.offerNumber || '').replace(/^ANG-/i, ''));




  const clearStalePointerLock = () => {
    try {
      if (document.body.style.pointerEvents === 'none') document.body.style.pointerEvents = '';
    } catch { /* noop */ }
  };

  useEffect(() => {
    clearStalePointerLock();
    const onFocus = () => clearStalePointerLock();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  useEffect(() => {
    if (signLinkOpen || approvalOpen) return;
    clearStalePointerLock();
    const t = window.setTimeout(clearStalePointerLock, 150);
    return () => window.clearTimeout(t);
  }, [signLinkOpen, approvalOpen]);

  const closeApproval = () => {
    setApprovalOpen(false);
    window.setTimeout(clearStalePointerLock, 0);
    window.setTimeout(clearStalePointerLock, 150);
  };

  const openApproval = (o: OfferSnapshot) => {
    clearStalePointerLock();
    setApprovalOffer(o);
    setApprovalNote(o.approvalNote || '');
    setApprovalOpen(true);
  };

  const submitApproval = async (decision: 'approved' | 'rejected') => {
    if (!approvalOffer) return;
    setApprovalBusy(true);
    try {
      await setOfferApproval(approvalOffer.offerNumber, decision, approvalNote.trim() || null);
      toast.success(decision === 'approved' ? 'Angebot freigegeben.' : 'Angebot abgelehnt.');
      closeApproval();
      await reload();
    } catch (e: any) {
      toast.error('Fehler: ' + (e?.message || 'Unbekannt'));
    } finally {
      setApprovalBusy(false);
    }
  };

  const toggleSelectApproval = (offerNumber: string) => {
    setSelectedApprovals(prev => {
      const next = new Set(prev);
      if (next.has(offerNumber)) next.delete(offerNumber); else next.add(offerNumber);
      return next;
    });
  };
  const toggleSelectAllApprovals = () => {
    setSelectedApprovals(prev =>
      prev.size === pendingOffers.length
        ? new Set()
        : new Set(pendingOffers.map(o => o.offerNumber))
    );
  };
  const bulkApprove = async (mode: 'selected' | 'all') => {
    const targets = mode === 'all'
      ? pendingOffers.map(o => o.offerNumber)
      : pendingOffers.filter(o => selectedApprovals.has(o.offerNumber)).map(o => o.offerNumber);
    if (!targets.length) {
      toast.info('Keine Angebote ausgewählt.');
      return;
    }
    if (!window.confirm(`${targets.length} Angebot(e) freigeben?`)) return;
    setBulkApprovingBusy(true);
    let ok = 0, fail = 0;
    for (const n of targets) {
      try { await setOfferApproval(n, 'approved', null); ok++; }
      catch { fail++; }
    }
    setBulkApprovingBusy(false);
    setSelectedApprovals(new Set());
    toast.success(`${ok} freigegeben${fail ? `, ${fail} fehlgeschlagen` : ''}.`);
    await reload();
  };

  const openSignLink = async (offerNumber: string) => {
    // Pre-open a tab synchronously so popup blockers allow it later.
    const popup = typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null;
    setSignLinkOpen(true);
    setSignLinkOffer(offerNumber);
    setSignLinkUrl(null);
    setSignLinkExpires(null);
    setSignLinkError(null);
    setSignLinkLoading(true);
    try {
      const { data, error } = await supabase
        .from('alix_sign_requests')
        .select('token, expires_at, status, created_at')
        .eq('offer_number', offerNumber)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data?.token) {
        // Vollständiges Angebot inkl. Positionen/Zahlung laden – die Liste
        // enthält nur Summenspalten (ohne payload.lines).
        const full = await getOffer(offerNumber);
        const offer = full || offers.find((o) => o.offerNumber === offerNumber);
        const customerEmail = offer?.customer?.email;
        if (!offer || !customerEmail) {
          setSignLinkError('Für dieses Angebot wurde noch kein Unterschriftslink erstellt und es fehlt eine Kunden-E-Mail-Adresse.');
          return;
        }


        const { data: created, error: createError } = await supabase.functions.invoke('alix-sign-create', {
          body: {
            offer_number: offerNumber,
            offer_payload: offer,
            pdf_base64: (() => { try { return buildOfferPdfBase64(offer as any); } catch { return null; } })(),
            customer_id: offer.customer?.id || null,
            customer_email: customerEmail,
            customer_name: offer.customer?.contact_name || offer.customer?.company_name || null,
            base_url: 'https://alixwork.de',
            expires_days: 14,
          },
        });
        if (createError || (created as any)?.error) {
          throw new Error(createError?.message || (created as any)?.error || 'Link konnte nicht erstellt werden.');
        }

        const createdUrl = (created as any)?.sign_url || ((created as any)?.token ? `https://alixwork.de/sign/${(created as any).token}` : null);
        if (!createdUrl) throw new Error('Link konnte nicht erstellt werden.');
        setSignLinkUrl(createdUrl);
        setSignLinkExpires((created as any)?.expires_at || null);
        toast.success('Neuer Unterschriftslink wurde erstellt.');
        if (popup) popup.location.href = createdUrl;
      } else {
        const url = `https://alixwork.de/sign/${data.token}`;
        setSignLinkUrl(url);
        setSignLinkExpires(data.expires_at || null);
        if (popup) popup.location.href = url;
      }
    } catch (e: any) {
      if (popup) popup.close();
      setSignLinkError(e?.message || 'Link konnte nicht geladen werden.');
    } finally {
      setSignLinkLoading(false);
    }
  };

  const copySignLink = async () => {
    if (!signLinkUrl) return;
    try {
      await navigator.clipboard.writeText(signLinkUrl);
      toast.success('Link in Zwischenablage kopiert.');
    } catch {
      toast.error('Kopieren fehlgeschlagen.');
    }
  };

  const reload = async () => {
    const list = await listOffers();
    setOffers(list);
    // Liste sofort anzeigen – die Auftrags-Verknüpfungen werden im Hintergrund nachgeladen.
    setLoading(false);
    void enrichOrderMatches(list);
  };

  /** Ermittelt (im Hintergrund) welche Angebote bereits zu einem Auftrag gehören. */
  const enrichOrderMatches = async (list: OfferSnapshot[]) => {
    // 1) Direktes Matching über die Auftragsnummer (Angebotsnummer ohne "ANG-")
    const candidates = Array.from(new Set(list.map(o => (o.offerNumber || '').replace(/^ANG-/i, '')).filter(Boolean)));

    // 2) Matching über den Kunden: nur die Kunden auflösen, die in den Angeboten
    //    vorkommen (statt bisher alle Aufträge + alle Kunden zu laden).
    const offerCustomerIds = Array.from(new Set(list.map(o => o.customer?.id).filter(Boolean))) as string[];
    const offerNames = Array.from(new Set(
      list.map(o => (o.customer?.company_name || o.customer?.contact_name || '').trim()).filter(Boolean)
    ));

    const chunk = <T,>(arr: T[], size: number): T[][] => {
      const out: T[][] = [];
      for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
      return out;
    };

    const [orderNumRes, custRes] = await Promise.all([
      candidates.length
        ? Promise.all(chunk(candidates, 200).map(c =>
            supabase.from('orders').select('order_number').in('order_number', c)))
        : Promise.resolve([]),
      offerNames.length
        ? Promise.all(chunk(offerNames, 100).map(c =>
            supabase.from('customers').select('id, company_name, contact_name').in('company_name', c)))
        : Promise.resolve([]),
    ]);

    setOrderNumbers(new Set(
      orderNumRes.flatMap((r: any) => (r.data || []).map((x: any) => x.order_number))
    ));

    const idToName = new Map<string, string>();
    custRes.flatMap((r: any) => r.data || []).forEach((c: any) => {
      const n = (c.company_name || c.contact_name || '').trim().toLowerCase();
      if (n) idToName.set(c.id, n);
    });
    offerCustomerIds.forEach(id => {
      if (idToName.has(id)) return;
      const o = list.find(x => x.customer?.id === id);
      const n = (o?.customer?.company_name || o?.customer?.contact_name || '').trim().toLowerCase();
      if (n) idToName.set(id, n);
    });

    const ids = Array.from(idToName.keys());
    if (!ids.length) { setOrderCustomerNames(new Set()); return; }

    const ordersByCust = await Promise.all(
      chunk(ids, 200).map(c => supabase.from('orders').select('customer_id').in('customer_id', c))
    );
    const names = new Set<string>();
    ordersByCust.flatMap((r: any) => r.data || []).forEach((r: any) => {
      const n = idToName.get(r.customer_id);
      if (n) names.add(n);
    });
    setOrderCustomerNames(names);
  };

  useEffect(() => {
    (async () => {
      await reload();
      // Legacy-Migration blockiert den ersten Seitenaufbau nicht mehr.
      const migrated = await migrateLegacyOffersOnce();
      if (migrated > 0) {
        toast.success(`${migrated} lokal gespeicherte Angebote in die zentrale Datenbank übernommen.`);
        await reload();
      }
    })();
  }, []);


  // Sync signed offers from alix_sign_requests
  const retriedSigned = useRef<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    // Bereits unterschriebene Angebote ohne Auftrag (z. B. fehlgeschlagene Umwandlung) einmal pro Sitzung nachholen.
    const retryMissingOrders = async () => {
      const recent = signedOffersNeedingOrder(offers, new Set(), retriedSigned.current);
      if (recent.length === 0) return;
      const { data: existing, error } = await supabase
        .from('orders').select('order_number').in('order_number', recent.flatMap(orderNumbersForOffer));
      if (error || cancelled) return;
      const missing = signedOffersNeedingOrder(
        offers, new Set((existing || []).map((r: any) => r.order_number)), retriedSigned.current,
      );
      if (missing.length === 0) return;
      missing.forEach((num) => retriedSigned.current.add(num));
      await Promise.all(missing.map((num) =>
        supabase.functions.invoke('convert-signed-offer-to-order', { body: { offer_number: num } })
          .catch((e) => console.warn('convert offer retry failed', num, e))
      ));
      if (!cancelled) await reload();
    };
    const syncSigned = async () => {
      await retryMissingOrders();
      const open = offers.filter(o => o.status !== 'signed' && o.status !== 'order').map(o => o.offerNumber);
      if (open.length === 0) return;
      const { data, error } = await supabase
        .from('alix_sign_requests')
        .select('offer_number, status, signed_at')
        .in('offer_number', open)
        .eq('status', 'unterschrieben');
      if (error || !data || cancelled || data.length === 0) return;
      const signedMap = new Map(data.map((r: any) => [r.offer_number, r.signed_at]));
      await Promise.all(
        Array.from(signedMap.keys()).map((num) =>
          supabase.functions.invoke('convert-signed-offer-to-order', { body: { offer_number: num } })
            .catch((e) => console.warn('convert offer failed', num, e))
        )
      );
      await Promise.all(
        Array.from(signedMap.entries()).map(([num, at]) =>
          updateOfferStatus(num, 'signed', at || new Date().toISOString()).catch(() => null)
        )
      );
      await reload();
    };
    syncSigned();
    const onFocus = () => syncSigned();
    const onVisible = () => { if (document.visibilityState === 'visible') syncSigned(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const iv = window.setInterval(syncSigned, 30000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(iv);
    };
  }, [offers.length]);

  const markNoDeal = async (offerNumber: string) => {
    if (!isSuperAdmin) {
      toast.error('Nur der Super Admin kann ein Angebot als "Kein Deal" markieren.');
      return;
    }
    if (!confirm(`Angebot ${offerNumber} als "Kein Deal" markieren? Es gilt danach als abgelehnt.`)) return;
    try {
      await setOfferApproval(offerNumber, 'rejected', 'Kein Deal');
      toast.success('Angebot als "Kein Deal" markiert.');
      await reload();
    } catch (e: any) {
      toast.error('Fehler: ' + (e?.message || 'Unbekannt'));
    }
  };

  const remove = async (offerNumber: string) => {
    if (!confirm(`Angebot ${offerNumber} löschen?`)) return;
    try {
      await deleteOfferDb(offerNumber);
      toast.success('Angebot gelöscht.');
      reload();
    } catch (e: any) {
      toast.error('Löschen fehlgeschlagen: ' + (e?.message || 'Unbekannter Fehler'));
    }
  };

  const toggleSelectOffer = (offerNumber: string) => {
    setSelectedOffers(prev => {
      const next = new Set(prev);
      if (next.has(offerNumber)) next.delete(offerNumber); else next.add(offerNumber);
      return next;
    });
  };
  const toggleSelectAllVisible = () => {
    setSelectedOffers(prev =>
      prev.size === visibleOffers.length && visibleOffers.length > 0
        ? new Set()
        : new Set(visibleOffers.map(o => o.offerNumber)),
    );
  };

  const duplicateSelected = async () => {
    const targets = visibleOffers.filter(o => selectedOffers.has(o.offerNumber)).map(o => o.offerNumber);
    if (targets.length === 0) return;
    if (!confirm(`${targets.length} Angebot(e) identisch duplizieren? Jede Kopie erhält eine neue Angebotsnummer.`)) return;
    setDuplicating(true);
    let ok = 0;
    const created: string[] = [];
    for (const nr of targets) {
      try {
        created.push(await duplicateOffer(nr));
        ok++;
      } catch (e: any) {
        toast.error(`${nr}: ${e?.message || 'Duplizieren fehlgeschlagen'}`);
      }
    }
    setDuplicating(false);
    setSelectedOffers(new Set());
    if (ok > 0) toast.success(`${ok} Kopie(n) erstellt: ${created.join(', ')}`);
    await reload();
  };

  const duplicateOne = async (offerNumber: string) => {
    setDuplicating(true);
    try {
      const nr = await duplicateOffer(offerNumber);
      toast.success(`Kopie erstellt: ${nr}`);
      await reload();
    } catch (e: any) {
      toast.error('Duplizieren fehlgeschlagen: ' + (e?.message || 'Unbekannt'));
    } finally {
      setDuplicating(false);
    }
  };

  return (
    <div className="container mx-auto p-6 space-y-6">
      <PageHeader
        icon={FileText}
        title="Angebote"
        subtitle="Übersicht aller von allen Mitarbeitern erstellten Angebote."
        noBreadcrumbs
        meta={<InfinityStatusBadge kind="done" label={`${offers.length}`} />}
        actions={
          <div className="flex items-center gap-2">
            {isSuperAdmin && (
              <Button
                variant="outline"
                className="border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                onClick={() => {
                  if (pendingCount === 0) {
                    toast.info('Keine offenen Freigaben.');
                    return;
                  }
                  setPendingPanelOpen(v => !v);
                }}
                title="Offene Freigaben (nur Super Admin)"
              >
                <ShieldCheck className="h-4 w-4 mr-2" />
                Freigaben{pendingCount > 0 ? ` (${pendingCount})` : ''}
              </Button>
            )}
            <Button asChild className="gold-gradient text-black hover:opacity-90">
              <Link to="/verkauf/angebot/neu"><FilePlus className="h-4 w-4 mr-2" />Neues Angebot</Link>
            </Button>
          </div>
        }
      />

      {isSuperAdmin && pendingPanelOpen && pendingCount > 0 && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
            <CardTitle className="text-base flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-amber-400" /> Offene Freigaben ({pendingCount})
              {selectedApprovals.size > 0 && (
                <span className="text-xs font-normal text-amber-300">· {selectedApprovals.size} ausgewählt</span>
              )}
            </CardTitle>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
                disabled={bulkApprovingBusy || selectedApprovals.size === 0}
                onClick={() => bulkApprove('selected')}
              >
                <CheckCircle2 className="h-4 w-4 mr-2" /> Ausgewählte freigeben
              </Button>
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-500 text-white"
                disabled={bulkApprovingBusy || pendingCount === 0}
                onClick={() => bulkApprove('all')}
              >
                <ShieldCheck className="h-4 w-4 mr-2" /> Alle freigeben ({pendingCount})
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setPendingPanelOpen(false)}>Schließen</Button>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={pendingOffers.length > 0 && selectedApprovals.size === pendingOffers.length}
                      onCheckedChange={toggleSelectAllApprovals}
                      aria-label="Alle auswählen"
                    />
                  </TableHead>
                  <TableHead>Angebotsnr.</TableHead>
                  <TableHead>Kunde</TableHead>
                  <TableHead className="text-right">Summe</TableHead>
                  <TableHead className="text-right">Aktion</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pendingOffers.map(o => (
                  <TableRow key={o.offerNumber}>
                    <TableCell>
                      <Checkbox
                        checked={selectedApprovals.has(o.offerNumber)}
                        onCheckedChange={() => toggleSelectApproval(o.offerNumber)}
                        aria-label={`Auswählen ${o.offerNumber}`}
                      />
                    </TableCell>
                    <TableCell className="font-mono text-xs">{o.offerNumber}</TableCell>
                    <TableCell>{o.customer?.company_name || o.customer?.contact_name || '—'}</TableCell>
                    <TableCell className="text-right">{fmtMoney(o.totals?.gross || 0)}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                        onClick={() => openApproval(o)}
                      >
                        <ShieldCheck className="h-4 w-4 mr-2" /> Prüfen
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {!loading && <OfferCreatorChart offers={offers} isSigned={isSignedOffer} />}


      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-row items-center justify-between gap-3 flex-wrap">
            <CardTitle>Liste ({filteredOffers.length})</CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Kunde, Angebotsnr. oder Verkaufsberater"
                  aria-label="Angebote durchsuchen"
                  className="pl-8"
                />
              </div>
              <ViewToggle value={viewMode} onChange={setViewMode} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={pageSize} onValueChange={(v) => setPageSize(v as any)}>
              <SelectTrigger className="w-[140px] h-9"><SelectValue placeholder="Anzeige" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10 pro Seite</SelectItem>
                <SelectItem value="20">20 pro Seite</SelectItem>
                <SelectItem value="50">50 pro Seite</SelectItem>
                <SelectItem value="all">Alle</SelectItem>
              </SelectContent>
            </Select>
            <Popover open={advisorSelectOpen} onOpenChange={setAdvisorSelectOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" aria-label="Verkaufsberater auswählen" aria-expanded={advisorSelectOpen} className="w-full sm:w-[240px] h-9 justify-between gap-2 font-normal">
                  <span className="truncate">{creatorFilter === 'alle' ? 'Alle Verkaufsberater' : creatorFilter}</span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
                <Command>
                  <CommandInput placeholder="Verkaufsberater suchen…" />
                  <CommandList>
                    <CommandEmpty>Kein Verkaufsberater gefunden.</CommandEmpty>
                    <CommandGroup>
                      {['alle', ...Array.from(new Set(offers.map(o => offerSalesAdvisor(o) || 'Nicht angegeben'))).sort((a, b) => a.localeCompare(b, 'de'))].map(name => (
                        <CommandItem key={name} value={name === 'alle' ? 'Alle Verkaufsberater' : name} onSelect={() => { setCreatorFilter(name); setAdvisorSelectOpen(false); }}>
                          <Check className={`mr-2 h-4 w-4 shrink-0 ${creatorFilter === name ? 'opacity-100' : 'opacity-0'}`} />
                          <span className="break-words">{name === 'alle' ? 'Alle Verkaufsberater' : name}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <Select value={dateRange} onValueChange={(v) => setDateRange(v as any)}>
              <SelectTrigger className="w-[180px] h-9"><SelectValue placeholder="Zeitraum" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="month">Letzter Monat</SelectItem>
                <SelectItem value="3months">Letzte 3 Monate</SelectItem>
                <SelectItem value="year">Letztes Jahr</SelectItem>
                <SelectItem value="all">Gesamte Zeit</SelectItem>
              </SelectContent>
            </Select>
            <Select value={orderFilter} onValueChange={(v) => setOrderFilter(v as any)}>
              <SelectTrigger className="w-[220px] h-9"><SelectValue placeholder="Auftragsstatus" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="alle">Alle Angebote</SelectItem>
                <SelectItem value="offen">Angebot offen</SelectItem>
                <SelectItem value="auftrag">Als Auftrag übernommen</SelectItem>
                <SelectItem value="signed">Unterzeichnet – in Aufträge übernommen</SelectItem>
              </SelectContent>
            </Select>
            <Select value={dealFilter} onValueChange={(v) => setDealFilter(v as any)}>
              <SelectTrigger className="w-[200px] h-9"><SelectValue placeholder="Deal-Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="alle">Alle Deal-Status</SelectItem>
                <SelectItem value="offen">Angebot offen</SelectItem>
                <SelectItem value="angenommen">Angebot angenommen</SelectItem>
                <SelectItem value="abgelehnt">Abgelehnt</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        {selectedOffers.size > 0 && (
          <div className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2">
            <span className="text-sm">{selectedOffers.size} Angebot(e) markiert</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setSelectedOffers(new Set())}>Auswahl aufheben</Button>
              <Button size="sm" disabled={duplicating} onClick={duplicateSelected} className="gold-gradient text-black hover:opacity-90">
                <Copy className="h-4 w-4 mr-2" />
                {duplicating ? 'Dupliziere…' : 'Duplizieren (neue Nummer)'}
              </Button>
            </div>
          </div>
        )}
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-muted-foreground">Lade Angebote…</div>
          ) : offers.length === 0 ? (
            <div className="p-8">
              <EmptyState icon={FileText} title="Noch keine Angebote" description="Sobald Angebote erstellt wurden, erscheinen sie hier." compact />
            </div>
          ) : viewMode === 'cards' ? (
            <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
              {visibleOffers.map(o => {
                const approval = (o.approvalStatus || 'pending') as 'pending' | 'approved' | 'rejected';
                const canEditOrSign = approval === 'approved' || isSuperAdmin;
                return (
                  <button
                    key={o.offerNumber}
                    type="button"
                    onClick={() => {
                      if (!canEditOrSign) {
                        toast.info('Angebot wartet auf Freigabe durch den Super Admin.');
                        return;
                      }
                      navigate(`/verkauf/angebot/neu?edit=${encodeURIComponent(o.offerNumber)}`);
                    }}
                    className="text-left rounded-xl border border-border bg-card/60 p-4 transition-colors hover:bg-muted/50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{o.offerNumber}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {approval === 'approved' ? 'Freigegeben' : approval === 'rejected' ? 'Abgelehnt' : 'Wartet'}
                      </Badge>
                    </div>
                    <div className="mt-2 font-medium truncate">
                      {o.customer?.company_name || o.customer?.contact_name || '—'}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">{o.customer?.email || '—'}</div>
                    <div className="mt-3 flex items-center justify-between text-sm">
                      <span className="text-xs text-muted-foreground">
                        {o.offerDate ? new Date(o.offerDate).toLocaleDateString('de-DE') : '—'}
                      </span>
                      <span className="font-semibold tabular-nums">{fmtMoney(o.totals?.gross || 0)}</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground truncate">{offerSalesAdvisor(o) || 'Nicht angegeben'}</div>
                  </button>
                );
              })}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={visibleOffers.length > 0 && selectedOffers.size === visibleOffers.length}
                      onCheckedChange={toggleSelectAllVisible}
                      aria-label="Alle markieren"
                    />
                  </TableHead>
                  <TableHead>Angebotsnr.</TableHead>
                  <TableHead>Datum</TableHead>
                  <TableHead>Kunde</TableHead>
                  <TableHead>E-Mail</TableHead>
                  <TableHead>Verkaufsberater</TableHead>
                  <TableHead className="text-right">Gesamt</TableHead>
                  <TableHead>Freigabe</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-40 text-right">Aktionen</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleOffers.map(o => {
                  const isOrder = o.status === 'order';
                  const isSigned = o.status === 'signed';
                  const approval = (o.approvalStatus || 'pending') as 'pending' | 'approved' | 'rejected';
                  const isApproved = approval === 'approved';
                  const canEditOrSign = isApproved || isSuperAdmin;
                  return (
                  <Fragment key={o.offerNumber}>
                  <TableRow
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => {
                      if (!canEditOrSign) {
                        toast.info('Angebot wartet auf Freigabe durch den Super Admin.');
                        return;
                      }
                      navigate(`/verkauf/angebot/neu?edit=${encodeURIComponent(o.offerNumber)}`);
                    }}
                  >
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={selectedOffers.has(o.offerNumber)}
                        onCheckedChange={() => toggleSelectOffer(o.offerNumber)}
                        aria-label={`Angebot ${o.offerNumber} markieren`}
                      />
                    </TableCell>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-2">
                        {(() => {
                          const hasOrder = orderNumbers.has((o.offerNumber || '').replace(/^ANG-/i, ''));
                          const custKey = (o.customer?.company_name || o.customer?.contact_name || '').trim().toLowerCase();
                          const hasCustomerOrder = !!custKey && orderCustomerNames.has(custKey);
                          if (hasOrder) {
                            return (
                              <CheckCircle2
                                className="h-4 w-4 text-emerald-500 shrink-0"
                                aria-label="Auftrag zu diesem Angebot vorhanden"
                              />
                            );
                          }
                          if (hasCustomerOrder) {
                            return (
                              <CheckCircle2
                                className="h-4 w-4 text-sky-400/70 shrink-0"
                                aria-label="Kein Auftrag zu diesem Angebot – Kunde hat andere Aufträge"
                              />
                            );
                          }
                          return <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" aria-label="Kein Auftrag vorhanden" />;
                        })()}

                        {o.offerNumber}
                      </span>
                    </TableCell>
                    <TableCell>{o.offerDate ? new Date(o.offerDate).toLocaleDateString('de-DE') : '—'}</TableCell>
                    <TableCell>{o.customer?.company_name || o.customer?.contact_name || '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{o.customer?.email || '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{offerSalesAdvisor(o) || 'Nicht angegeben'}</TableCell>
                    <TableCell className="text-right font-semibold">{fmtMoney(o.totals?.gross || 0)}</TableCell>
                    <TableCell>
                      {approval === 'approved' ? (
                        <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                          <ShieldCheck className="h-3 w-3" /> Freigegeben
                        </span>
                      ) : approval === 'rejected' ? (
                        <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium bg-destructive/10 text-destructive border border-destructive/20">
                          <ShieldX className="h-3 w-3" /> Abgelehnt
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                          <Clock className="h-3 w-3" /> Wartet auf Freigabe
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {isSigned ? (
                        <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                          <CheckCircle2 className="h-3 w-3" />
                          Unterzeichnet · in Aufträge übernommen
                        </span>
                      ) : (
                        <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${isOrder ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'}`}>
                          {isOrder ? 'Als Auftrag übernommen' : 'Angebot offen'}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      {isSuperAdmin && approval !== 'approved' && (
                        <Button variant="ghost" size="icon" onClick={() => openApproval(o)} title="Freigeben / Ablehnen">
                          <ShieldCheck className="h-4 w-4 text-amber-400" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={!canEditOrSign}
                        onClick={() => canEditOrSign && navigate(`/verkauf/angebot/neu?edit=${encodeURIComponent(o.offerNumber)}&download=1`)}
                        title={canEditOrSign ? 'PDF herunterladen' : 'Erst nach Freigabe verfügbar'}
                      >
                        <Download className="h-4 w-4" />
                      </Button>
                      {!isOrder && !isSigned && (
                        canEditOrSign ? (
                          <Button variant="ghost" size="icon" asChild title="Bearbeiten">
                            <Link to={`/verkauf/angebot/neu?edit=${encodeURIComponent(o.offerNumber)}`}>
                              <Pencil className="h-4 w-4" />
                            </Link>
                          </Button>
                        ) : (
                          <Button variant="ghost" size="icon" disabled title="Erst nach Freigabe bearbeitbar">
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )
                      )}
                      {!isSigned && (
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={!canEditOrSign}
                          onClick={() => canEditOrSign && openSignLink(o.offerNumber)}
                          title={canEditOrSign ? 'Unterschriftslink anzeigen' : 'Erst nach Freigabe verfügbar'}
                        >
                          <Link2 className="h-4 w-4" />
                        </Button>
                      )}
                      {approval !== 'rejected' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!isSuperAdmin}
                          onClick={() => markNoDeal(o.offerNumber)}
                          title={isSuperAdmin ? 'Als "Kein Deal" markieren (Angebot abgelehnt)' : 'Nur Super Admin darf "Kein Deal" markieren'}
                          className="text-white hover:bg-destructive/10 hover:text-white disabled:opacity-60"
                        >
                          <XCircle className="h-4 w-4 mr-1" /> Kein Deal
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={duplicating}
                        onClick={() => duplicateOne(o.offerNumber)}
                        title="Angebot duplizieren (neue Angebotsnummer)"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => remove(o.offerNumber)} title="Löschen">
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                  <TableRow key={`${o.offerNumber}-note`} className="hover:bg-transparent border-b">
                    <TableCell colSpan={10} className="pt-0 pb-3" onClick={(e) => e.stopPropagation()}>
                      <OfferNoteRow offerNumber={o.offerNumber} initial={o.listNote || ''} />
                    </TableCell>
                  </TableRow>
                  </Fragment>
                  );

                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {approvalOpen && approvalOffer && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !approvalBusy) closeApproval();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="approval-dialog-title"
            className="w-full max-w-lg rounded-lg border border-border bg-background p-6 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h2 id="approval-dialog-title" className="flex items-center gap-2 text-lg font-semibold leading-none tracking-tight">
                <ShieldCheck className="h-5 w-5 text-amber-400" /> Angebot freigeben
              </h2>
              <p className="text-sm text-muted-foreground">
                {`Angebot ${approvalOffer.offerNumber} · ${approvalOffer.customer?.company_name || approvalOffer.customer?.contact_name || ''} · ${fmtMoney(approvalOffer.totals?.gross || 0)}`}
              </p>
            </div>
            <div className="mt-4 space-y-2">
              <label className="text-xs text-muted-foreground" htmlFor="approval-note">Notiz (optional)</label>
              <Textarea id="approval-note" rows={3} value={approvalNote} onChange={(e) => setApprovalNote(e.target.value)} placeholder="z. B. Hinweise zur Freigabe…" />
            </div>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="ghost" onClick={closeApproval} disabled={approvalBusy}>Abbrechen</Button>
              <Button variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => submitApproval('rejected')} disabled={approvalBusy}>
                <ShieldX className="h-4 w-4 mr-2" /> Ablehnen
              </Button>
              <Button className="bg-emerald-600 hover:bg-emerald-500 text-white" onClick={() => submitApproval('approved')} disabled={approvalBusy}>
                <ShieldCheck className="h-4 w-4 mr-2" /> Freigeben
              </Button>
            </div>
          </section>
        </div>
      )}


      <Dialog open={signLinkOpen} onOpenChange={setSignLinkOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Link2 className="h-5 w-5" /> Unterschriftslink</DialogTitle>
            <DialogDescription>
              {signLinkOffer ? `Angebot ${signLinkOffer}` : ''}
              {signLinkExpires ? ` · gültig bis ${new Date(signLinkExpires).toLocaleDateString('de-DE')}` : ''}
            </DialogDescription>
          </DialogHeader>
          {signLinkLoading ? (
            <div className="py-4 text-sm text-muted-foreground">Lade Link…</div>
          ) : signLinkError ? (
            <div className="py-2 text-sm text-destructive">{signLinkError}</div>
          ) : signLinkUrl ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Input readOnly value={signLinkUrl} onFocus={(e) => e.currentTarget.select()} />
                <Button onClick={copySignLink} className="shrink-0"><Copy className="h-4 w-4 mr-2" />Kopieren</Button>
              </div>
              <a
                href={signLinkUrl}
                target="_blank"
                rel="noreferrer"
                className="block break-all text-xs text-primary underline hover:no-underline"
              >
                {signLinkUrl}
              </a>
            </div>
          ) : null}
          <DialogFooter>
            {signLinkUrl && (
              <Button variant="outline" asChild>
                <a href={signLinkUrl} target="_blank" rel="noreferrer">Im neuen Tab öffnen</a>
              </Button>
            )}
            <Button variant="ghost" onClick={() => setSignLinkOpen(false)}>Schließen</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
