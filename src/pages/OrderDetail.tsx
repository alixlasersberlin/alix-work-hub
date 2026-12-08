import { SkeletonForm } from '@/components/infinity/Skeleton';
import { deviceConfigLines } from '@/lib/producthub/deviceConfig';


const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  '€': 'EUR', 'EUR': 'EUR', 'eur': 'EUR',
  '$': 'USD', 'USD': 'USD',
  'CHF': 'CHF', 'chf': 'CHF', 'Fr': 'CHF', 'SFr': 'CHF',
  '£': 'GBP', 'GBP': 'GBP',
};
const normalizeCurrency = (c?: string | null): string => {
  if (!c) return 'EUR';
  const trimmed = String(c).trim();
  if (CURRENCY_SYMBOL_MAP[trimmed]) return CURRENCY_SYMBOL_MAP[trimmed];
  return /^[A-Za-z]{3}$/.test(trimmed) ? trimmed.toUpperCase() : 'EUR';
};
import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { canCreateNote } from '@/lib/note-access';
import { canEditOrderAfterInvoice } from '@/lib/order-invoice-edit-access';
import { withAt } from '@/lib/atSuffix';
import { sourceLabel, sourceFlag } from '@/lib/source-system';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import {
  ArrowLeft, ClipboardList, Building2, FileText, History, Loader2, Inbox, Send, Pencil, X, Check, Shield, ShieldCheck, Package, CalendarIcon, CalendarClock, Truck, Euro, Mail, Landmark, Plus, Trash2, ShoppingCart, ShoppingBag, CheckCircle2, Hash, MessageSquare, ChevronDown, Briefcase, Wrench, AlertCircle, PenLine, Share2
} from 'lucide-react';
import DeliveryApprovalPanel from '@/components/delivery/DeliveryApprovalPanel';
import { useDeliveryRelease, DeliveryReleaseGuard } from '@/components/delivery/DeliveryReleaseGuard';
import { lieferscheinSkipsRelease } from '@/lib/delivery-approval/lieferschein-access';
import { createRestbestellungMarker, hasPendingRestbestellung } from '@/lib/restbestellung';
import { sendDepositReceivedNotice } from '@/lib/send-deposit-received-notice';
import { postPaymentToJournal } from '@/lib/finance/journal';
import { settleDepositInvoices } from '@/lib/finance/deposit-settle';
import { computeDepositStatus } from '@/lib/deposit-status';
import BankFinancingTab from '@/components/BankFinancingTab';
import AtPurchaseTab from '@/components/AtPurchaseTab';
import AtApprovalTab from '@/components/AtApprovalTab';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { StatusBadge } from '@/components/StatusBadge';
import InstallmentPlanDialog, { type InstallmentPlanDialogHandle } from '@/components/InstallmentPlanDialog';
import SepaMandatButton, { type SepaMandatHandle } from '@/components/SepaMandatButton';
import OrderEditDialog from '@/components/OrderEditDialog';
import OrderItemsEditDialog from '@/components/OrderItemsEditDialog';
import OrderSingleItemEditDialog from '@/components/OrderSingleItemEditDialog';
import OrderFullEditDialog from '@/components/OrderFullEditDialog';

import OrderDeferDialog from '@/components/OrderDeferDialog';
import MietkaufDialog, { type MietkaufDialogHandle } from '@/components/MietkaufDialog';
import WareneingangDialog, { type WareneingangDialogHandle } from '@/components/WareneingangDialog';
import DeliveryNoteTab from '@/components/DeliveryNoteTab';
import OrderDeliveryStatusPanel from '@/components/delivery/OrderDeliveryStatusPanel';
import AuftragsbestaetigungTab from '@/components/AuftragsbestaetigungTab';
import OrderConfirmationTab from '@/components/OrderConfirmationTab';
import AzInvoiceTab from '@/components/AzInvoiceTab';
import CreateInvoiceDialog from '@/components/CreateInvoiceDialog';
import CustomerSmsTab from '@/components/CustomerSmsTab';
import { sendCustomerShippingNotice } from '@/lib/send-customer-shipping-notice';
import { sendReviewInvitation } from '@/lib/review-invitation';
import { VipBadge } from '@/components/VipBadge';
import { isOrderVip } from '@/lib/vip';
import CustomerFeedbackCard from '@/components/feedback/CustomerFeedbackCard';
import OrderVatPanel, { useOrderVatState } from '@/components/OrderVatPanel';
import MediapaketOrderTab from '@/components/MediapaketOrderTab';
import SocialOnboardingOrderTab from '@/components/SocialOnboardingOrderTab';
import { CatalogSnapshotsPanel } from '@/components/catalog/CatalogSnapshotsPanel';
import { SignatureRequestButton } from '@/components/signaturen/SignatureRequestButton';
import AlixDocsPanel from '@/components/alixdocs/AlixDocsPanel';
import { OrderDocumentsWizard } from '@/components/orders/OrderDocumentsWizard';
import OrderChangeRequestDialog from '@/components/OrderChangeRequestDialog';

export default function OrderDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, profile, isAdmin, hasRole } = useAuth();

  // Nach Auftragserstellung dürfen nur Admin/Super Admin den Auftrag ändern.
  const canWrite = isAdmin;

  const [order, setOrder] = useState<any>(null);
  const canAddNote = canCreateNote(user?.id, profile, !!order);
  // Österreich darf Anzahlungen nur bei -AT-Aufträgen (zoho_eu_2) erfassen
  const canWriteDeposit = canEditOrderAfterInvoice(
    canWrite || (order?.source_system === 'zoho_eu_2' && hasRole('Österreich')),
    order?.invoice_sent_at,
    isAdmin,
  );
  const [customer, setCustomer] = useState<any>(null);
  const [notes, setNotes] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [vatState] = useOrderVatState(id);
  const totalTax = items.reduce((s, i) => s + (Number(i.tax_amount) || 0), 0);
  const applyMode = (grossAmount: number, taxAmount: number) =>
    vatState.priceMode === 'netto' ? grossAmount - (Number(taxAmount) || 0) : grossAmount;
  const priceLabel = vatState.priceMode === 'netto' ? 'netto' : 'brutto';
  const [history, setHistory] = useState<any[]>([]);
  const [poCount, setPoCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'items' | 'serials' | 'deposit' | 'financing' | 'at_purchase' | 'at_approval' | 'freigaben' | 'lieferstatus' | 'packages' | 'confirmation' | 'lieferschein' | 'auftragsbestaetigung' | 'az_invoice' | 'mediapaket' | 'social_fragebogen' | 'alixdocs' | 'docwizard' | 'notes' | 'emails' | 'sms' | 'history' | 'raw'>('overview');
  const [serialDevices, setSerialDevices] = useState<Array<{ id: string; serial_number: string; model_name: string; notes: string | null; updated_at: string | null }>>([]);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [depositOk, setDepositOk] = useState(false);
  const [depositBy, setDepositBy] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  const [depositAdditional, setDepositAdditional] = useState('');
  const [depositBookingDate, setDepositBookingDate] = useState('');
  const [savingDeposit, setSavingDeposit] = useState(false);
  const [additionalDeposits, setAdditionalDeposits] = useState<any[]>([]);
  const [financeDeposits, setFinanceDeposits] = useState<any[]>([]);
  const [newAddAmount, setNewAddAmount] = useState('');
  const [newAddDate, setNewAddDate] = useState('');
  const [newAddNote, setNewAddNote] = useState('');
  const [newAddGeleistet, setNewAddGeleistet] = useState<'ja' | 'nein'>('nein');
  const [addingDeposit, setAddingDeposit] = useState(false);
  const [azInvoiceDoc, setAzInvoiceDoc] = useState<{ download_token: string | null; file_path: string | null; file_name: string | null } | null>(null);
  const [emailLogs, setEmailLogs] = useState<Array<{ id: string; recipient_email: string | null; subject: string | null; template: string | null; status: string | null; provider_message_id: string | null; sent_at: string | null; created_at: string; metadata: any }>>([]);
  const [resendingId, setResendingId] = useState<string | null>(null);


  // Note form
  const [newNote, setNewNote] = useState('');
  const [newNoteType, setNewNoteType] = useState('general');
  const [submitting, setSubmitting] = useState(false);
  const [editNoteId, setEditNoteId] = useState<string | null>(null);
  const [editNoteText, setEditNoteText] = useState('');
  const [editingShipDate, setEditingShipDate] = useState(false);
  const [shipDateValue, setShipDateValue] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [changeRequestOpen, setChangeRequestOpen] = useState(false);
  const [itemsEditOpen, setItemsEditOpen] = useState(false);
  const [editItem, setEditItem] = useState<any | null>(null);
  const [fullEditOpen, setFullEditOpen] = useState(false);

  const [deferOpen, setDeferOpen] = useState(false);
  const [restPending, setRestPending] = useState(false);

  const sepaRef = useRef<SepaMandatHandle>(null);
  const mietkaufRef = useRef<MietkaufDialogHandle>(null);
  const ratenplanRef = useRef<InstallmentPlanDialogHandle>(null);
  const wareneingangRef = useRef<WareneingangDialogHandle>(null);


  useEffect(() => {
    if (!id) return;
    hasPendingRestbestellung(id).then(setRestPending);
  }, [id]);

  // Auto-Tab via ?tab=az_invoice (oder anderer Key) beim Öffnen
  const deliveryRelease = useDeliveryRelease(id);
  const validTabs = ['overview','items','serials','deposit','financing','at_purchase','at_approval','freigaben','lieferstatus','packages','confirmation','lieferschein','auftragsbestaetigung','az_invoice','mediapaket','social_fragebogen','alixdocs','docwizard','notes','emails','sms','history','raw'] as const;
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && (validTabs as readonly string[]).includes(t)) {
      setActiveTab(t as any);
    }
    // nur beim Mount auswerten
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Aktiven Tab in den sichtbaren Bereich scrollen (horizontal scrollbare Tab-Leiste)
  useEffect(() => {
    const el = document.querySelector(`[data-tab-key="${activeTab}"]`) as HTMLElement | null;
    if (el) {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      } catch {
        el.scrollIntoView();
      }
    }
    // URL-Parameter aktuell halten, ohne History zuzumüllen
    const current = searchParams.get('tab');
    if (current !== activeTab) {
      const next = new URLSearchParams(searchParams);
      if (activeTab === 'overview') next.delete('tab');
      else next.set('tab', activeTab);
      setSearchParams(next, { replace: true });
    }
  }, [activeTab]);

  // Beim Öffnen des Anzahlungs-Tabs die Werte immer frisch aus der Datenbank holen,
  // damit nie mit veralteten/leeren Feldern gespeichert wird.
  useEffect(() => {
    if (!id || activeTab !== 'deposit') return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('orders')
        .select('deposit_amount, deposit_additional, deposit_ok, deposit_ok_by, deposit_booking_date')
        .eq('id', id)
        .maybeSingle();
      if (cancelled || !data) return;
      setOrder((prev: any) => (prev ? { ...prev, ...data } : prev));
      setDepositOk(!!(data as any).deposit_ok);
      setDepositBy((data as any).deposit_ok_by || '');
      setDepositAmount((data as any).deposit_amount != null ? String((data as any).deposit_amount) : '');
      setDepositAdditional((data as any).deposit_additional != null ? String((data as any).deposit_additional) : '');
      setDepositBookingDate((data as any).deposit_booking_date || '');
    })();
    return () => { cancelled = true; };
  }, [id, activeTab]);


  useEffect(() => {
    if (!id) return;
    loadAll();
  }, [id]);

  /**
   * light = true: nur Auftrag/Positionen/Notizen/Anzahlungen neu laden (schnelles Refresh nach dem Speichern).
   * Die teuren Zusatzabfragen (Seriennummern, E-Mail-Log, Produktionsbestellungen, Bankdaten) laufen
   * ausschließlich beim ersten Laden – und dort parallel statt nacheinander.
   */
  async function loadAll(opts?: { light?: boolean }) {
    const light = !!opts?.light;
    if (!light) setLoading(true);
    const [oRes, nRes, hRes, iRes, adRes, fdRes] = await Promise.all([
      supabase.from('orders').select('*, customers(*)').eq('id', id!).maybeSingle(),
      supabase.from('order_notes').select('*').eq('order_id', id!).order('created_at', { ascending: false }),
      supabase.from('order_status_history').select('*').eq('order_id', id!).order('created_at', { ascending: false }),
      supabase.from('order_items').select('*').eq('order_id', id!).order('item_order', { ascending: true }),
      supabase.from('order_additional_deposits' as any).select('*').eq('order_id', id!).order('booking_date', { ascending: true }),
      supabase.from('finance_deposits' as any).select('gross_amount, paid_amount, open_amount, status, deposit_number').eq('order_id', id!),
    ]);
    setOrder(oRes.data);
    const baseCust = oRes.data?.customers as any;
    setNotes(nRes.data ?? []);
    setItems(iRes.data ?? []);
    setHistory(hRes.data ?? []);
    setAdditionalDeposits((adRes as any).data ?? []);
    setFinanceDeposits(((fdRes as any).data ?? []) as any[]);


    setDepositOk(!!oRes.data?.deposit_ok);
    setDepositBy(oRes.data?.deposit_ok_by || '');
    setDepositAmount(oRes.data?.deposit_amount != null ? String(oRes.data.deposit_amount) : '');
    setDepositAdditional(oRes.data?.deposit_additional != null ? String(oRes.data.deposit_additional) : '');
    setDepositBookingDate((oRes.data as any)?.deposit_booking_date || '');

    if (light) {
      if (baseCust) setCustomer((prev: any) => ({ ...(prev ?? {}), ...baseCust }));
      return;
    }

    const custEmail = (baseCust?.email || '').trim();
    const emailFilters: string[] = [`metadata->>idempotency_key.ilike.%${id}%`];
    if (custEmail) emailFilters.push(`recipient_email.ilike.${custEmail}`);

    const [bdRes, azRes, poRes, serialsRes, logsRes] = await Promise.all([
      baseCust?.id
        ? supabase.from('customer_bank_details').select('iban, bic, bank_name').eq('customer_id', baseCust.id).maybeSingle()
        : Promise.resolve({ data: null } as any),
      supabase
        .from('order_documents')
        .select('download_token, file_path, file_name, created_at')
        .eq('order_id', id!)
        .eq('document_type', 'Anzahlungsrechnung')
        .order('created_at', { ascending: false })
        .limit(1),
      oRes.data?.order_number
        ? supabase.from('production_orders').select('id', { count: 'exact', head: true }).eq('order_number', oRes.data.order_number)
        : Promise.resolve({ count: 0 } as any),
      supabase
        .from('lager_devices')
        .select('id, serial_number, model_name, notes, updated_at, reserved_order_id, delivered_order_id')
        .or(`reserved_order_id.eq.${id},delivered_order_id.eq.${id}`)
        .order('updated_at', { ascending: false }),
      supabase
        .from('email_send_log')
        .select('id, recipient_email, subject, template, status, provider_message_id, sent_at, created_at, metadata')
        .or(emailFilters.join(','))
        .gte('created_at', new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString())
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    setCustomer(baseCust ? { ...baseCust, ...((bdRes as any)?.data ?? { iban: null, bic: null, bank_name: null }) } : baseCust);
    setAzInvoiceDoc((azRes as any)?.data?.[0] ?? null);
    setPoCount((poRes as any)?.count || 0);
    setSerialDevices(((serialsRes as any)?.data as any) ?? []);
    setEmailLogs(((logsRes as any)?.data as any) ?? []);

    setLoading(false);
  }


  // Anzeige: originale Zoho-Auftragsnummer + "-AT" Suffix für Alix Austria
  const displayOrderNumbers = order?.order_number ? [withAt(order.order_number, order.source_system)] : [];
  const primaryDisplayNumber = withAt(order?.order_number, order?.source_system) || '';

  async function submitNote() {
    if (!newNote.trim() || !id || !user || !canAddNote || submitting) return;
    setSubmitting(true);
    try {
      const { error } = await supabase.from('order_notes').insert({
        order_id: id,
        note_text: newNote.trim(),
        note_type: newNoteType,
        created_by: user.id,
      });
      if (error) throw error;
      setNewNote('');
      setNewNoteType('general');
      const { data, error: readError } = await supabase.from('order_notes').select('*').eq('order_id', id).order('created_at', { ascending: false });
      if (readError) {
        toast.warning('Notiz gespeichert, Liste konnte nicht aktualisiert werden. Bitte neu laden.');
      } else {
        setNotes(data ?? []);
        toast.success('Notiz gespeichert');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Notiz konnte nicht gespeichert werden. Ihre Eingabe bleibt erhalten.');
    } finally {
      setSubmitting(false);
    }
  }

  async function saveEditNote() {
    if (!editNoteId || !editNoteText.trim()) return;
    await supabase.from('order_notes').update({ note_text: editNoteText.trim() }).eq('id', editNoteId);
    setEditNoteId(null);
    const { data } = await supabase.from('order_notes').select('*').eq('order_id', id!).order('created_at', { ascending: false });
    setNotes(data ?? []);
  }

  async function saveDeposit() {
    if (depositOk && !depositBy.trim()) {
      toast.error('Bitte Mitarbeitername eintragen');
      return;
    }
    setSavingDeposit(true);
    const depositChanged = !!order?.deposit_ok !== depositOk || (order?.deposit_ok_by || '') !== depositBy.trim();
    const depositJustConfirmed = depositOk && !order?.deposit_ok;
    // Schutz: ein leeres Betragsfeld darf einen bereits hinterlegten Betrag NICHT löschen
    // (z. B. wenn die Seite den Wert nicht geladen hatte). Löschen nur bewusst mit "0".
    const storedAmount = order?.deposit_amount != null ? Number(order.deposit_amount) : null;
    let parsedAmount = depositAmount.trim() ? parseFloat(depositAmount.replace(',', '.')) : null;
    if (parsedAmount == null && storedAmount != null && storedAmount > 0) {
      parsedAmount = storedAmount;
      setDepositAmount(String(storedAmount));
      toast.info(`Hinterlegte Anzahlung ${storedAmount.toLocaleString('de-DE')} € beibehalten (Feld war leer).`);
    }
    const storedAdditional = order?.deposit_additional != null ? Number(order.deposit_additional) : null;
    let parsedAdditional = depositAdditional.trim() ? parseFloat(depositAdditional.replace(',', '.')) : null;
    if (parsedAdditional == null && storedAdditional != null && storedAdditional > 0) {
      parsedAdditional = storedAdditional;
      setDepositAdditional(String(storedAdditional));
    }
    const { error } = await supabase.from('orders').update({
      deposit_ok: depositOk,
      deposit_ok_by: depositOk ? depositBy.trim() : null,
      deposit_ok_at: depositOk ? (depositChanged ? new Date().toISOString() : order?.deposit_ok_at) : null,
      deposit_amount: parsedAmount,
      deposit_additional: parsedAdditional,
      deposit_booking_date: depositOk && depositBookingDate ? depositBookingDate : null,
    } as any).eq('id', id!);

    setSavingDeposit(false);
    if (error) { toast.error('Fehler: ' + error.message); return; }
    toast.success('Anzahlung gespeichert');
    if (depositJustConfirmed) {
      const mail = await sendDepositReceivedNotice(id!, {
        depositAmount: parsedAmount,
        depositDate: depositBookingDate || new Date().toISOString(),
        trigger: 'automatisch',
      });
      if (mail.ok) toast.success(mail.message); else toast.error('Anzahlungs-Mail nicht versendet: ' + mail.message);
      if (parsedAmount && parsedAmount > 0) {
        await postPaymentToJournal({
          order_id: id!,
          order_number: order?.order_number ?? null,
          customer_id: order?.customer_id ?? null,
          amount_gross: parsedAmount,
          booking_date: depositBookingDate || null,
          description: `Anzahlung Auftrag ${order?.order_number || ''} · bestätigt von ${depositBy.trim()}`,
          source_table: 'orders',
          source_id: id!,
          vorgang: 'Anzahlung',
        });
        const settle = await settleDepositInvoices(id!, parsedAmount);
        if (settle.ok && settle.settled.length) {
          toast.success(`Anzahlungsrechnung(en) als bezahlt verbucht: ${settle.settled.join(', ')}`);
        } else if (!settle.ok) {
          toast.error('AZ-Rechnung nicht verbucht: ' + (settle.error ?? ''));
        }
      }

    }
    loadAll({ light: true });
  }


  async function addAdditionalDeposit() {
    const amt = newAddAmount.trim() ? parseFloat(newAddAmount.replace(',', '.')) : NaN;
    if (!Number.isFinite(amt) || amt <= 0) { toast.error('Bitte gültigen Betrag eingeben'); return; }
    if (!newAddDate) { toast.error('Bitte Datum auswählen'); return; }
    setAddingDeposit(true);
    const isGeleistet = newAddGeleistet === 'ja';
    const { data: inserted, error } = await supabase.from('order_additional_deposits' as any).insert({
      order_id: id!,
      amount: amt,
      booking_date: newAddDate,
      note: newAddNote.trim() || null,
      geleistet: isGeleistet,
      created_by: user?.id ?? null,
    } as any).select('id').maybeSingle();
    setAddingDeposit(false);
    if (error) { toast.error('Fehler: ' + error.message); return; }
    const depId = (inserted as any)?.id as string | undefined;
    setNewAddAmount(''); setNewAddDate(''); setNewAddNote(''); setNewAddGeleistet('nein');
    toast.success('Weitere Anzahlung hinzugefügt');
    if (isGeleistet) {
      const mail = await sendDepositReceivedNotice(id!, {
        depositAmount: amt,
        depositDate: newAddDate,
        trigger: 'automatisch',
        keySuffix: depId ? `add-${depId}` : `add-${Date.now()}`,
      });
      if (mail.ok) toast.success(mail.message); else toast.error('Anzahlungs-Mail nicht versendet: ' + mail.message);
      await postPaymentToJournal({
        order_id: id!,
        order_number: order?.order_number ?? null,
        customer_id: order?.customer_id ?? null,
        amount_gross: amt,
        booking_date: newAddDate,
        description: `Weitere Anzahlung Auftrag ${order?.order_number || ''}${newAddNote.trim() ? ' · ' + newAddNote.trim() : ''}`,
        source_table: 'order_additional_deposits',
        source_id: depId ?? null,
        vorgang: 'Anzahlung',
      });
    }

    loadAll({ light: true });
  }

  async function toggleDepositGeleistet(depId: string, value: boolean) {
    toast.info('Anzahlungen können nur unter Buchhaltung → Anzahlungen gebucht werden.');
    if (depId || value || !depId) return;
    const prev = additionalDeposits.find(d => d.id === depId);
    const { error } = await supabase.from('order_additional_deposits' as any).update({ geleistet: value } as any).eq('id', depId);
    if (error) { toast.error('Fehler: ' + error.message); return; }
    setAdditionalDeposits(p => p.map(d => d.id === depId ? { ...d, geleistet: value } : d));
    if (value && !prev?.geleistet) {
      const mail = await sendDepositReceivedNotice(id!, {
        depositAmount: prev?.amount ?? null,
        depositDate: prev?.booking_date ?? new Date().toISOString(),
        trigger: 'automatisch',
        keySuffix: `add-${depId}`,
      });
      if (mail.ok) toast.success(mail.message); else toast.error('Anzahlungs-Mail nicht versendet: ' + mail.message);
      if (prev?.amount) {
        await postPaymentToJournal({
          order_id: id!,
          order_number: order?.order_number ?? null,
          customer_id: order?.customer_id ?? null,
          amount_gross: Number(prev.amount) || 0,
          booking_date: prev?.booking_date ?? null,
          description: `Weitere Anzahlung Auftrag ${order?.order_number || ''}${prev?.note ? ' · ' + prev.note : ''}`,
          source_table: 'order_additional_deposits',
          source_id: depId,
          vorgang: 'Anzahlung',
        });
      }
    }

  }

  async function deleteAdditionalDeposit(depId: string) {
    if (!confirm('Diese Anzahlung wirklich löschen?')) return;
    const { error } = await supabase.from('order_additional_deposits' as any).delete().eq('id', depId);
    if (error) { toast.error('Fehler: ' + error.message); return; }
    toast.success('Anzahlung gelöscht');
    loadAll({ light: true });
  }

  if (loading) return <SkeletonForm fields={10} />;
  if (!order) return <div className="p-8 text-center text-muted-foreground">Auftrag nicht gefunden.</div>;

  const formatAddr = (a: any) => {
    if (!a) return '—';
    if (typeof a === 'string') return a;
    const street = a.address || a.street || '';
    const zip = a.zip || '';
    const city = a.city || '';
    const country = a.country || '';
    const parts = [street, `${zip} ${city}`.trim(), country].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : '—';
  };


  const packages: any[] = Array.isArray(order?.raw_data?.packages) ? order.raw_data.packages : [];

  const emailNotes = notes.filter((n: any) => n.note_type === 'email');
  const generalNotes = notes.filter((n: any) => n.note_type !== 'email');

  const isAtOrder = order?.source_system === 'zoho_eu_2';
  const canSeeAtPurchase = isAtOrder && (hasRole('Super Admin') || hasRole('Österreich'));
  const canSeeAtApproval = isAtOrder && (hasRole('Super Admin') || hasRole('Admin') || hasRole('Österreich'));

  const depositStatusForBadge = computeDepositStatus(
    { deposit_amount: depositAmount, deposit_additional: depositAdditional, deposit_ok: depositOk },
    additionalDeposits,
  );
  const depositTabBadge = depositStatusForBadge.isPartial
    ? '!'
    : (order?.deposit_ok ? '✓' : ((Number(order?.deposit_amount) || 0) > 0 ? undefined : undefined));

  const overviewTab = { key: 'overview', label: 'Übersicht', icon: ClipboardList };
  const tabMenus: Array<{ name: string; icon: any; tabs: any[] }> = [
    {
      name: 'Artikel',
      icon: Package,
      tabs: [
        { key: 'items', label: 'Artikel', icon: Package, count: items.length },
        { key: 'serials', label: 'Seriennummer', icon: Hash, count: serialDevices.length },
        { key: 'packages', label: 'Pakete', icon: Truck, count: packages.length },
      ],
    },
    {
      name: 'Auftrag',
      icon: FileText,
      tabs: [
        { key: 'confirmation', label: 'Auftragsbestätigung', icon: FileText },
        { key: 'lieferschein', label: 'Lieferschein', icon: FileText },
        { key: 'auftragsbestaetigung', label: 'Auftrag Unterzeichnet', icon: FileText },
        { key: 'az_invoice', label: 'AZ Rechnung', icon: Euro, badge: (Number(order?.deposit_amount) || 0) > 0 ? '€' : undefined },
        { key: 'mediapaket', label: 'Mediapaket', icon: Briefcase },
        { key: 'social_fragebogen', label: 'Social-Fragenkatalog', icon: Share2 },
        { key: 'alixdocs', label: 'Dokumente', icon: FileText },
        
        { key: 'deposit', label: 'Anzahlung', icon: Euro, badge: depositTabBadge },
        { key: 'financing', label: 'Finanzierung', icon: Landmark },
        ...(canSeeAtPurchase ? [{ key: 'at_purchase', label: 'Einkauf AT', icon: ShoppingBag }] : []),
        ...(canSeeAtApproval ? [{ key: 'at_approval', label: 'Freigabe AT', icon: CheckCircle2 }] : []),
        { key: 'freigaben', label: 'Freigaben', icon: ShieldCheck },
        { key: 'lieferstatus', label: 'Lieferstatus (Portal)', icon: Truck },

      ],
    },
    {
      name: 'Kommunikation',
      icon: MessageSquare,
      tabs: [
        { key: 'notes', label: 'Notizen', icon: FileText, count: generalNotes.length },
        { key: 'emails', label: 'E-Mails', icon: Mail, count: emailNotes.length },
        { key: 'sms', label: 'SMS Versand', icon: MessageSquare },
        { key: 'history', label: 'Historie', icon: History, count: history.length },
        ...(isAdmin ? [{ key: 'raw', label: 'Rohdaten', icon: Shield }] : []),
      ],
    },
  ];

  // Aktions-Menüs (Backoffice & Bearbeitung) — vor Kommunikation
  type ActionItem = { key: string; label: string; icon: any; onClick: () => void | Promise<void>; disabled?: boolean; title?: string };
  const actionMenus: Array<{ name: string; icon: any; items: ActionItem[] }> = [
    ...(canWrite ? [{
      name: 'Backoffice',
      icon: Briefcase,
      items: [
        { key: 'edit', label: 'Ändern', icon: Pencil, onClick: () => setEditOpen(true) },
        {
          key: 'email-kunde', label: 'E-Mail an Kunde', icon: Mail,
          disabled: sendingEmail || !customer?.email,
          title: !customer?.email ? 'Kunde hat keine E-Mail-Adresse' : 'Voravisierung an Kunde senden',
          onClick: async () => {
            setSendingEmail(true);
            const r = await sendCustomerShippingNotice(order.id, undefined, 'manuell', 'customer_shipping_notice');
            setSendingEmail(false);
            if (r.ok) { toast.success(r.message); loadAll(); }
            else toast.error(r.message);
          },
        },
        {
          key: 'email-transfer', label: 'Status TRANSFER senden', icon: Truck,
          disabled: sendingEmail || !customer?.email,
          title: !customer?.email ? 'Kunde hat keine E-Mail-Adresse' : 'Transportstatus an Kunde senden',
          onClick: async () => {
            setSendingEmail(true);
            const r = await sendCustomerShippingNotice(order.id, undefined, 'manuell', 'customer_in_transit');
            setSendingEmail(false);
            if (r.ok) { toast.success(r.message); loadAll(); }
            else toast.error(r.message);
          },
        },
        ...(hasRole('Super Admin') ? [{
          key: 'auftragsbestaetigung-email', label: 'Auftragsbestätigung Email', icon: Mail,
          onClick: () => setSearchParams({ tab: 'confirmation' }),
        }] : []),
        { key: 'sepa', label: 'SEPA Mandat', icon: FileText, onClick: () => sepaRef.current?.trigger() },
        { key: 'mietkauf', label: 'Mietkauf', icon: FileText, onClick: () => mietkaufRef.current?.open() },
        {
          key: 'mietkauf-buchen',
          label: (order as any)?.is_mietkauf ? 'Vermietung lösen' : 'MIETKAUF buchen',
          icon: FileText,
          onClick: async () => {
            const next = !(order as any)?.is_mietkauf;
            const { data: auth } = await supabase.auth.getUser();
            const { error } = await supabase.from('orders').update({
              is_mietkauf: next,
              mietkauf_booked_at: next ? new Date().toISOString() : null,
              mietkauf_booked_by: next ? (auth?.user?.id ?? null) : null,
            } as any).eq('id', order.id);
            if (error) { toast.error(error.message); return; }
            toast.success(next ? 'Auftrag nach „In Vermietung" gebucht' : 'Auftrag aus der Vermietung entfernt');
            loadAll({ light: true });
          },
        },
        { key: 'ratenplan', label: 'Ratenplan', icon: FileText, onClick: () => ratenplanRef.current?.open() },
        { key: 'wareneingang', label: 'Wareneingang', icon: Inbox, onClick: () => wareneingangRef.current?.generatePdf() },
        {
          key: 'sig-request', label: 'Signatur anfordern', icon: PenLine,
          onClick: () => {
            sessionStorage.setItem('sig_handoff_v1', JSON.stringify({
              entity_type: 'order', entity_id: order.id,
              document_type: 'auftrag',
              title: `Auftrag ${withAt(order.order_number, order.source_system)}`,
              customer_id: order.customer_id,
            }));
            navigate('/signaturen/neu');
          },
        },
      ] as ActionItem[],
    }] : []),
    ...(!canWrite ? [{
      name: 'Finanzen',
      icon: FileText,
      items: [
        { key: 'sepa', label: 'SEPA Mandat', icon: FileText, onClick: () => sepaRef.current?.trigger() },
        { key: 'ratenplan', label: 'Ratenplan', icon: FileText, onClick: () => ratenplanRef.current?.open() },
      ] as ActionItem[],
    }] : []),
    ...(canWrite ? [{
      name: 'Bearbeitung',
      icon: Wrench,
      items: [
        ...((() => {
          const st = String(order.order_status || '').toLowerCase();
          const zohoShipped = Array.isArray((order as any).raw_data?.packages)
            && (order as any).raw_data.packages.some((p: any) =>
              ['delivered', 'shipped'].includes(String(p?.status || '').toLowerCase())
              || ['delivered', 'shipped'].includes(String(p?.shipment_status || '').toLowerCase()));
          const alreadyFulfilled = ['geliefert', 'invoiced', 'closed', 'delivered'].includes(st)
            || (order as any).invoiced_flag === true
            || zohoShipped;
          return alreadyFulfilled ? [] : [
            ...(st !== 'geliefert' ? [{
              key: 'mark-delivered', label: 'Als geliefert markieren', icon: Truck,
              onClick: async () => {
                const { data: devs } = await supabase
                  .from('lager_devices')
                  .select('model_name, serial_number')
                  .eq('reserved_order_id', order.id);
                const prefetchedDevices = devs || [];
                const { error } = await supabase.from('orders').update({ order_status: 'geliefert' }).eq('id', order.id);
                if (error) { toast.error('Fehler: ' + error.message); return; }
                toast.success('Auftrag als geliefert markiert');
                const mail = await sendCustomerShippingNotice(order.id, undefined, 'automatisch', 'customer_delivered', prefetchedDevices);
                if (mail.ok) toast.success(mail.message); else toast.error('E-Mail nicht versendet: ' + mail.message);
                sendReviewInvitation(order.id, { manual: false }).catch(() => {});
                loadAll({ light: true });
              },
            }] : []),
            {
              key: 'trigger-order', label: 'Bestellung auslösen', icon: ShoppingBag,
              onClick: () => navigate(`/order/neu?order_id=${order.id}`),
            },
          ] as ActionItem[];
        })()),
        ...(hasRole('Super Admin') ? [{
          key: 'review-manual', label: 'Bewertung manuell senden', icon: Mail,
          onClick: async () => {
            if (!order.customer_email) { toast.error('Für diesen Auftrag ist keine Kunden-E-Mail hinterlegt.'); return; }
            const res = await sendReviewInvitation(order.id, { manual: true });
            if (res?.ok) toast.success(res.message || 'Bewertungseinladung versendet');
            else toast.error(res?.message || 'Bewertungseinladung fehlgeschlagen');
          },
        }] : []),
        { key: 'docwizard', label: 'Dokumente (geführt)', icon: FileText, onClick: () => setActiveTab('docwizard') },
        { key: 'defer', label: 'Zurückstellen', icon: CalendarClock, onClick: () => setDeferOpen(true) },
      ] as ActionItem[],
    }] : []),
  ];

  return (
    <div className="p-6 lg:p-8 animate-fade-in min-w-0 max-w-full h-[calc(100vh-4rem)] overflow-y-auto overflow-x-hidden">
      <Button variant="ghost" className="mb-4 text-muted-foreground hover:text-foreground" onClick={() => navigate(order.source_system === 'zoho_eu_2' ? '/auftraege-at' : '/auftraege')}>
        <ArrowLeft className="w-4 h-4 mr-2" /> {order.source_system === 'zoho_eu_2' ? 'Zurück zu Aufträge AT' : 'Zurück zur Auftragsliste'}
      </Button>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground flex items-center gap-3 flex-wrap">
            {isOrderVip({ ...order, customers: customer }) && <VipBadge size="lg" />}
            {primaryDisplayNumber}
            <StatusBadge status={order.order_status || 'offen'} />
            {(order as any).invoiced_flag && (
              <span
                className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border bg-blue-500/10 text-blue-400 border-blue-500/20"
                title="Zoho hat für diesen Auftrag eine Rechnung erstellt"
              >
                geliefert
              </span>
            )}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {order.order_date ? new Date(order.order_date).toLocaleDateString('de-DE', { day: '2-digit', month: 'long', year: 'numeric' }) : '—'}
            {' · '}<span>{sourceFlag(order.source_system)} {sourceLabel(order.source_system)}</span>
          </p>
          {order.invoice_sent_at && (
            <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              Rechnung versendet · Auftragsänderungen nur durch Admin oder Super Admin
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {canWrite && order.order_status === 'teilgeliefert' && (
            restPending ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500/10 text-emerald-500 text-xs font-medium border border-emerald-500/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                In „Bestellung möglich"
              </span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                onClick={async () => {
                  const { error } = await createRestbestellungMarker(order.id);
                  if (error) { toast.error('Fehler: ' + error); return; }
                  toast.success('Restbestellung in „Bestellung möglich" übernommen');
                  setRestPending(true);
                }}
              >
                <ShoppingCart className="w-3.5 h-3.5 mr-1.5" /> Restbestellung erzeugen
              </Button>
            )
          )}
          {canWrite && (
            <CreateInvoiceDialog order={order} customer={customer} items={items} />
          )}
          {canWrite && (order as any)?.zoho_salesorder_id && String(order.source_system || '').startsWith('zoho') && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const t = toast.loading('Zoho Auftragsbestätigung wird geladen…');
                try {
                  const { data, error } = await supabase.functions.invoke('zoho-invoice-pdf', {
                    body: {
                      zoho_id: (order as any).zoho_salesorder_id,
                      source_system: order.source_system,
                      resource: 'salesorders',
                      document_ref: order.order_number,
                    },
                  });
                  if (error) throw error;
                  if ((data as any)?.error) throw new Error((data as any).error);
                  const b64 = (data as any)?.pdf_base64;
                  if (!b64) throw new Error('Kein PDF erhalten');
                  const bin = atob(b64);
                  const bytes = new Uint8Array(bin.length);
                  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `Auftragsbestaetigung_${order.order_number || (order as any).zoho_salesorder_id}.pdf`;
                  document.body.appendChild(a); a.click(); a.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 60_000);
                  toast.success(
                    (data as any)?.facsimile_applied
                      ? 'Auftragsbestätigung mit H. Tran Signatur geladen'
                      : 'Auftragsbestätigung geladen (ohne Signatur – Facsimile deaktiviert)',
                    { id: t }
                  );
                } catch (e: any) {
                  toast.error(e?.message || 'Download fehlgeschlagen', { id: t });
                }
              }}
            >
              <FileText className="w-3.5 h-3.5 mr-1.5" /> AB (Zoho) mit Signatur
            </Button>
          )}
          {canWrite && (
            <SignatureRequestButton
              entityType="order"
              entityId={order.id}
              documentType="auftrag"
              title={`Auftrag ${primaryDisplayNumber}`}
              customerId={(order as any).customer_id}
            />
          )}
          {!canWrite && (
            <Button size="sm" variant="outline" onClick={() => setChangeRequestOpen(true)}>
              <PenLine className="w-3.5 h-3.5 mr-1.5" /> Änderung vorschlagen
            </Button>
          )}
          {/* Headless mounts für Aktionen aus den Menüs */}
          <SepaMandatButton ref={sepaRef} order={order} hideTrigger />
          <MietkaufDialog ref={mietkaufRef} order={order ? { ...order, items } : order} hideTrigger />
          <InstallmentPlanDialog ref={ratenplanRef} order={order} hideTrigger />
          {/* Hinweis: Ratenplan ist für alle Rollen mit Auftragszugriff verfügbar */}
          <WareneingangDialog ref={wareneingangRef} order={order ? { ...order, items } : order} customer={customer} devices={serialDevices} hideTrigger />
        </div>
      </div>


      {/* Tabs */}
      <div className="flex flex-wrap items-stretch gap-x-1 gap-y-1 mb-6 border-b border-border">
        {(() => {
          const overviewActive = activeTab === overviewTab.key;
          const OvIcon = overviewTab.icon;
          return (
            <button
              key={overviewTab.key}
              data-tab-key={overviewTab.key}
              className={`flex items-center gap-2 px-3 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-px ${
                overviewActive ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setActiveTab(overviewTab.key as any)}
            >
              <OvIcon className="w-4 h-4" />
              <span>{overviewTab.label}</span>
            </button>
          );
        })()}
        {(() => {
          const renderTabMenu = (menu: { name: string; icon: any; tabs: any[] }) => {
            const activeChild = menu.tabs.find((t) => t.key === activeTab);
            const isActive = !!activeChild;
            const MIcon = menu.icon;
            return (
              <DropdownMenu key={`tab-${menu.name}`}>
                <DropdownMenuTrigger asChild>
                  <button
                    className={`flex items-center gap-2 px-3 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-px outline-none ${
                      isActive ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <MIcon className="w-4 h-4" />
                    <span>{menu.name}{activeChild ? ` · ${activeChild.label}` : ''}</span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-[220px]">
                  {menu.tabs.map((t: any) => {
                    const TIcon = t.icon;
                    const active = activeTab === t.key;
                    return (
                      <DropdownMenuItem
                        key={t.key}
                        data-tab-key={t.key}
                        onSelect={() => setActiveTab(t.key as any)}
                        className={active ? 'bg-primary/10 text-primary focus:bg-primary/15 focus:text-primary' : ''}
                      >
                        <TIcon className="w-4 h-4 mr-2" />
                        <span className="flex-1">{t.label}</span>
                        {typeof t.count === 'number' && (
                          <span className={`text-[11px] px-1.5 py-0.5 rounded-full ml-2 ${active ? 'bg-primary/15 text-primary' : 'bg-secondary text-muted-foreground'}`}>{t.count}</span>
                        )}
                        {t.badge && (
                          <span
                            className={`text-xs ml-2 ${t.badge === '!' ? 'text-orange-400 font-bold' : 'text-emerald-400'}`}
                            title={t.badge === '!' ? 'Teilzahlung – Restbetrag offen' : undefined}
                          >
                            {t.badge}
                          </span>
                        )}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          };

          const renderActionMenu = (name: 'Backoffice' | 'Bearbeitung' | 'Finanzen') => {
            const am = actionMenus.find((m) => m.name === name);
            if (!am || am.items.length === 0) return null;
            const AMIcon = am.icon;
            return (
              <DropdownMenu key={`act-${am.name}`}>
                <DropdownMenuTrigger asChild>
                  <button className="flex items-center gap-2 px-3 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-px outline-none border-transparent text-muted-foreground hover:text-foreground">
                    <AMIcon className="w-4 h-4" />
                    <span>{am.name}</span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-[240px]">
                  {am.items.map((it) => {
                    const ItIcon = it.icon;
                    return (
                      <DropdownMenuItem
                        key={it.key}
                        disabled={it.disabled}
                        title={it.title}
                        onSelect={(e) => { e.preventDefault(); it.onClick(); }}
                      >
                        <ItIcon className="w-4 h-4 mr-2" />
                        <span className="flex-1">{it.label}</span>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          };

          const artikel = tabMenus.find((m) => m.name === 'Artikel');
          const auftrag = tabMenus.find((m) => m.name === 'Auftrag');
          const kommunikation = tabMenus.find((m) => m.name === 'Kommunikation');

          return (
            <>
              {renderActionMenu('Bearbeitung')}
              {artikel && renderTabMenu(artikel)}
              {auftrag && renderTabMenu(auftrag)}
              {renderActionMenu('Backoffice')}
              {renderActionMenu('Finanzen')}
              {kommunikation && renderTabMenu(kommunikation)}
            </>
          );
        })()}
      </div>

      {/* Overview Tab */}
      {activeTab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-6 card-glow">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-primary" /> Auftragsdaten
              </h2>
              {hasRole('Super Admin') && (
                <Button size="sm" variant="outline" onClick={() => setFullEditOpen(true)} className="gap-1.5">
                  <Pencil className="w-3.5 h-3.5" /> Auftrag komplett bearbeiten
                </Button>
              )}
            </div>
            <dl className="space-y-3 text-sm">
              {[
                ['Auftragsnummer', displayOrderNumbers.join(', ')],
                ['Rechnungsnummer', displayOrderNumbers.join(', ')],
                ['Status', order.order_status || 'offen'],
                ['Betrag', order.total_amount != null ? `${Number(applyMode(Number(order.total_amount), totalTax)).toLocaleString('de-DE', { style: 'currency', currency: normalizeCurrency(order.currency) })} ${priceLabel}` : '—'],
                ['Vereinbarte Anzahlung', order.deposit_amount != null ? Number(order.deposit_amount).toLocaleString('de-DE', { style: 'currency', currency: normalizeCurrency(order.currency) }) : '—'],
                ['Anzahlung bezahlt', (() => {
                  const cur = normalizeCurrency(order.currency);
                  const fromFinance = financeDeposits.reduce((s, d) => s + (Number(d.paid_amount) || 0), 0);
                  const fromAdditional = additionalDeposits.filter((d: any) => d.geleistet).reduce((s: number, d: any) => s + (Number(d.amount) || 0), 0);
                  const fromOrder = order.deposit_ok ? (Number(order.deposit_amount) || 0) : 0;
                  const paid = fromFinance > 0 ? fromFinance : (fromAdditional + fromOrder);
                  if (!paid) return '—';
                  return paid.toLocaleString('de-DE', { style: 'currency', currency: cur });
                })()],
                ['Anzahlung offen', (() => {
                  const cur = normalizeCurrency(order.currency);
                  const agreed = (Number(order.deposit_amount) || 0) + (Number(order.deposit_additional) || 0);
                  const fromFinance = financeDeposits.reduce((s, d) => s + (Number(d.paid_amount) || 0), 0);
                  const fromAdditional = additionalDeposits.filter((d: any) => d.geleistet).reduce((s: number, d: any) => s + (Number(d.amount) || 0), 0);
                  const fromOrder = order.deposit_ok ? (Number(order.deposit_amount) || 0) : 0;
                  const paid = fromFinance > 0 ? fromFinance : (fromAdditional + fromOrder);
                  if (!agreed) return '—';
                  const open = Math.max(agreed - paid, 0);
                  return open.toLocaleString('de-DE', { style: 'currency', currency: cur });
                })()],
                ['Anzahlung geleistet am', order.deposit_booking_date ? new Date(order.deposit_booking_date).toLocaleDateString('de-DE') : (order.deposit_ok && order.deposit_ok_at ? new Date(order.deposit_ok_at).toLocaleDateString('de-DE') : '—')],
                ['Währung', order.currency],
                ['Bestelldatum', order.order_date ? new Date(order.order_date).toLocaleDateString('de-DE') : '—'],
                ['Verkäufer', order.salesperson_name || (order as any).raw_data?.salesperson_name || '—'],
                ['Quelle', `${sourceFlag(order.source_system)} ${sourceLabel(order.source_system)}`.trim()],
                ['Ext. Auftrags-ID', order.external_order_id],
                ['Intern Nummer', order.internal_number],
                ['Erstellt', new Date(order.created_at).toLocaleString('de-DE')],
              ].map(([l, v]) => (
                <div key={l as string} className="flex justify-between">
                  <dt className="text-muted-foreground">{l}</dt>
                  <dd className="text-foreground font-medium">{(v as string) || '—'}</dd>
                </div>
              ))}
              {/* Editable Expected Shipment Date */}
              <div className="flex justify-between items-center">
                <dt className="text-muted-foreground">Erw. Versanddatum</dt>
                <dd className="flex items-center gap-2">
                  {editingShipDate ? (
                    <>
                      <Input
                        type="date"
                        value={shipDateValue}
                        onChange={e => setShipDateValue(e.target.value)}
                        className="h-7 w-40 text-sm bg-secondary border-border"
                      />
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={async () => {
                        const val = shipDateValue || null;
                        const { error } = await supabase.from('orders').update({ expected_shipment_date: val }).eq('id', id!);
                        if (error) { toast.error('Fehler beim Speichern'); return; }
                        setOrder({ ...order, expected_shipment_date: val });
                        setEditingShipDate(false);
                        toast.success('Versanddatum aktualisiert');
                      }}>
                        <Check className="w-3.5 h-3.5 text-primary" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditingShipDate(false)}>
                        <X className="w-3.5 h-3.5" />
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="text-foreground font-medium">
                        {order.expected_shipment_date ? new Date(order.expected_shipment_date).toLocaleDateString('de-DE') : '—'}
                      </span>
                      {canWrite && (
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-foreground" onClick={() => {
                          setShipDateValue(order.expected_shipment_date ? new Date(order.expected_shipment_date).toISOString().split('T')[0] : '');
                          setEditingShipDate(true);
                        }}>
                          <Pencil className="w-3 h-3" />
                        </Button>
                      )}
                    </>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 card-glow">
            <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2 mb-4">
              <Building2 className="w-4 h-4 text-primary" /> Kundendaten
            </h2>
            {customer ? (
              <>
                <dl className="space-y-3 text-sm">
                  {[
                    ['Firma', customer.company_name],
                    ['Kontakt', customer.contact_name],
                    ['E-Mail', customer.email],
                    ['Telefon', customer.phone],
                    ['IBAN', customer.iban],
                    ['BIC', customer.bic],
                    ['Bank', customer.bank_name],
                    ['Rechnungsadresse', formatAddr(customer.billing_address)],
                    ['Lieferadresse', formatAddr(customer.shipping_address)],
                  ].map(([l, v]) => (
                    <div key={l as string} className="flex justify-between">
                      <dt className="text-muted-foreground">{l}</dt>
                      <dd className="text-foreground font-medium text-right max-w-[60%]">{(v as string) || '—'}</dd>
                    </div>
                  ))}
                </dl>
                <Button variant="ghost" className="mt-4 text-primary text-sm" onClick={() => navigate(`/kunden/${customer.id}`)}>
                  Kunde anzeigen →
                </Button>
                <OrderVatPanel orderId={id!} />
              </>
            ) : (
              <p className="text-muted-foreground text-sm">Keine Kundendaten verfügbar.</p>
            )}
          </div>
          <div className="lg:col-span-2">
            <CustomerFeedbackCard customerId={order?.customer_id ?? null} orderNumber={order?.order_number ?? null} />
          </div>
        </div>
      )}

      {/* Items Tab */}
      {activeTab === 'items' && (
        <div className="rounded-xl border border-border bg-card p-6 card-glow">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
              <Package className="w-4 h-4 text-primary" /> Artikelpositionen
            </h2>
            {hasRole('Super Admin') && (
              <Button size="sm" variant="outline" onClick={() => setItemsEditOpen(true)} className="gap-1.5">
                <Pencil className="w-3.5 h-3.5" /> Positionen bearbeiten
              </Button>
            )}
          </div>

          {items.length === 0 ? (
            <div className="text-center py-8">
              <Inbox className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <p className="text-muted-foreground">Keine Artikel vorhanden.</p>
            </div>
          ) : (
            <div className="overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">#</TableHead>
                    <TableHead>Artikel</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead className="text-right">Menge</TableHead>
                    <TableHead>Einheit</TableHead>
                    <TableHead className="text-right">Einzelpreis</TableHead>
                    <TableHead className="text-right">Rabatt</TableHead>
                    <TableHead className="text-right">Steuer</TableHead>
                    <TableHead className="text-right">Betrag</TableHead>
                    {hasRole('Super Admin') && <TableHead className="w-10"></TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item, idx) => (
                    <TableRow key={item.id}>
                      <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                      <TableCell>
                        <div className="flex flex-col sm:flex-row sm:items-start gap-2">
                          {(item as any).product_image_url && (
                            <img
                              src={(item as any).product_image_url}
                              alt={item.item_name || 'Gerät'}
                              loading="lazy"
                              className="h-16 w-full sm:w-20 rounded bg-background object-contain shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium text-foreground">{item.item_name || '—'}</div>
                            {item.description && <div className="text-xs text-muted-foreground mt-0.5 max-w-xs truncate">{item.description}</div>}
                            {deviceConfigLines(item as any).map((t: string) => (
                              <div key={t} className="text-xs text-primary mt-0.5">{t}</div>
                            ))}
                          </div>
                        </div>


                      </TableCell>
                      <TableCell className="text-muted-foreground">{item.sku || '—'}</TableCell>
                      <TableCell className="text-right">{item.quantity != null ? Number(item.quantity).toLocaleString('de-DE') : '—'}</TableCell>
                      <TableCell className="text-muted-foreground">{item.unit || '—'}</TableCell>
                      <TableCell className="text-right">{item.rate != null ? Number(item.rate).toLocaleString('de-DE', { style: 'currency', currency: normalizeCurrency(order.currency) }) : '—'}</TableCell>
                      <TableCell className="text-right">{item.discount != null && Number(item.discount) > 0 ? Number(item.discount).toLocaleString('de-DE', { style: 'currency', currency: normalizeCurrency(order.currency) }) : '—'}</TableCell>
                      <TableCell className="text-right">{item.tax_amount != null && Number(item.tax_amount) > 0 ? Number(item.tax_amount).toLocaleString('de-DE', { style: 'currency', currency: normalizeCurrency(order.currency) }) : '—'}</TableCell>
                      <TableCell className="text-right font-medium">{item.amount != null ? Number(applyMode(Number(item.amount), item.tax_amount)).toLocaleString('de-DE', { style: 'currency', currency: normalizeCurrency(order.currency) }) : '—'}</TableCell>
                      {hasRole('Super Admin') && (
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0"
                            onClick={() => setEditItem(item)}
                            title="Artikel bearbeiten"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex justify-end mt-4 pt-3 border-t border-border">
                <div className="text-sm font-medium text-foreground">
                  Gesamt ({priceLabel}): {items.reduce((s, i) => s + applyMode(Number(i.amount) || 0, i.tax_amount), 0).toLocaleString('de-DE', { style: 'currency', currency: normalizeCurrency(order.currency) })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'items' && (
        <CatalogSnapshotsPanel
          usedInType="order"
          usedInIds={[order?.id, order?.order_number, order?.zoho_salesorder_id]}
          className="mt-4"
        />
      )}

      {/* Seriennummer Tab */}
      {activeTab === 'serials' && (
        <div className="rounded-xl border border-border bg-card p-6 card-glow">
          <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2 mb-4">
            <Hash className="w-4 h-4 text-primary" /> Gelieferte Geräte · Seriennummern
            <span className="text-xs font-normal text-muted-foreground ml-2">({serialDevices.length})</span>
          </h2>
          {serialDevices.length === 0 ? (
            <div className="text-sm text-muted-foreground">
              Diesem Auftrag sind aktuell keine Geräte mit Seriennummer zugeordnet.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Seriennummer</TableHead>
                  <TableHead>Modell</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Zuordnung</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {serialDevices.map((d) => {
                  const statusMatch = /\[Status:\s*([^\]]+)\]/.exec(d.notes ?? '');
                  const status = statusMatch?.[1]?.trim() || '—';
                  return (
                    <TableRow key={d.id}>
                      <TableCell className="font-mono text-sm">{d.serial_number}</TableCell>
                      <TableCell>{d.model_name}</TableCell>
                      <TableCell>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs border border-border bg-secondary/50">
                          {status}
                        </span>
                      </TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">
                        {d.updated_at ? new Date(d.updated_at).toLocaleDateString('de-DE') : '—'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      )}

      {/* Anzahlung Tab */}
      {activeTab === 'deposit' && (
        <div className="rounded-xl border border-border bg-card p-6 card-glow max-w-3xl">
          <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2 mb-4">
            <Euro className="w-4 h-4 text-primary" /> Anzahlung
          </h2>
          {(() => {
            const cur = normalizeCurrency(order.currency);
            const mainAmt = parseFloat(String(depositAmount).replace(',', '.')) || 0;
            const openMain = depositOk ? 0 : mainAmt;
            const openAdd = additionalDeposits.reduce((s, d) => s + (d.geleistet ? 0 : Number(d.amount) || 0), 0);
            const openTotal = openMain + openAdd;
            const paidTotal = (depositOk ? mainAmt : 0) + additionalDeposits.reduce((s, d) => s + (d.geleistet ? Number(d.amount) || 0 : 0), 0);
            const fmt = (n: number) => n.toLocaleString('de-DE', { style: 'currency', currency: cur });
            const isPartial = paidTotal > 0.005 && openTotal > 0.005;
            return (
              <>
                <div className="mb-4 grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border bg-secondary/30 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Offene Anzahlung</div>
                    <div className={`text-lg font-bold ${openTotal > 0 ? 'text-red-400' : 'text-emerald-400'}`}>{fmt(openTotal)}</div>
                  </div>
                  <div className="rounded-lg border border-border bg-secondary/30 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Geleistete Anzahlung</div>
                    <div className="text-lg font-bold text-emerald-400">{fmt(paidTotal)}</div>
                  </div>
                </div>
                {isPartial && (
                  <div className="mb-4 flex items-start gap-2 rounded-lg border border-orange-500/50 bg-orange-500/10 p-3 text-sm text-orange-300">
                    <AlertCircle className="w-4 h-4 mt-0.5 text-orange-400 shrink-0" />
                    <div>
                      <div className="font-semibold text-orange-200">Teilzahlung – Restbetrag offen</div>
                      <div className="text-xs text-orange-300/90">
                        Bisher geleistet: <span className="font-medium">{fmt(paidTotal)}</span> · Noch offen: <span className="font-medium">{fmt(openTotal)}</span>
                      </div>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
          <div className="space-y-4">

            <label className="flex items-center gap-3">
              <Checkbox checked={depositOk} disabled />
              <span className="text-sm font-semibold tracking-wide">ANZAHLUNG OK</span>
              <Link to={`/finance/offene-anzahlungen?q=${encodeURIComponent(order?.order_number ?? '')}`} className="text-xs text-primary hover:underline">
                Jetzt buchen unter Buchhaltung → Offene Anzahlungen
              </Link>
            </label>
            {depositOk && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground">Mitarbeiter (Name)</Label>
                  <Input value={depositBy} disabled readOnly className="bg-secondary border-border mt-1" />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Buchungsdatum</Label>
                  <Input type="date" value={depositBookingDate} disabled readOnly className="bg-secondary border-border mt-1" />
                </div>
              </div>
            )}
            <div>
              <Label className="text-xs text-muted-foreground">BETRAG</Label>
              <Input
                type="number"
                step="0.01"
                value={depositAmount}
                onChange={e => setDepositAmount(e.target.value)}
                placeholder="0,00"
                disabled={!canWriteDeposit}
                className="bg-secondary border-border mt-1 max-w-[240px]"
              />
            </div>

            {order.deposit_ok_at && (
              <p className="text-xs text-muted-foreground">
                Zuletzt bestätigt: {new Date(order.deposit_ok_at).toLocaleString('de-DE')}
                {order.deposit_ok_by ? ` · ${order.deposit_ok_by}` : ''}
              </p>
            )}
            {canWriteDeposit && (() => {
              const cur = normalizeCurrency(order.currency);
              const mainAmt = parseFloat(String(depositAmount).replace(',', '.')) || 0;
              const openMain = depositOk ? 0 : mainAmt;
              const openAdd = additionalDeposits.reduce((s, d) => s + (d.geleistet ? 0 : Number(d.amount) || 0), 0);
              const openTotal = openMain + openAdd;
              const fmt = (n: number) => n.toLocaleString('de-DE', { style: 'currency', currency: cur });
              return (
                <div className="flex items-center justify-between pt-2 gap-3 flex-wrap">
                  <div className="flex items-center gap-4 flex-wrap">
                    <Link
                      to="/finance/anzahlungen"
                      className="text-sm text-primary hover:underline"
                      title="Zur Anzahlungs-Übersicht"
                    >
                      Offene Anzahlung: <span className={openTotal > 0 ? 'font-semibold text-red-400' : 'font-semibold text-emerald-400'}>{fmt(openTotal)}</span> →
                    </Link>
                    {azInvoiceDoc && (
                      <a
                        href={azInvoiceDoc.download_token ? `https://alixwork.de/d/${azInvoiceDoc.download_token}` : '#'}
                        target="_blank"
                        rel="noreferrer"
                        onClick={async (e) => {
                          if (azInvoiceDoc.download_token) return;
                          e.preventDefault();
                          if (!azInvoiceDoc.file_path) return;
                          const { data } = await supabase.storage.from('order-invoices').createSignedUrl(azInvoiceDoc.file_path, 300);
                          if (data?.signedUrl) window.open(data.signedUrl, '_blank');
                        }}
                        className="text-sm text-primary hover:underline inline-flex items-center gap-1"
                        title={azInvoiceDoc.file_name || 'Anzahlungsrechnung öffnen'}
                      >
                        <FileText className="w-3.5 h-3.5" /> Anzahlungsrechnung öffnen →
                      </a>
                    )}

                  </div>
                  <Button onClick={saveDeposit} disabled={savingDeposit} className="gold-gradient text-primary-foreground">
                    {savingDeposit && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    Speichern
                  </Button>
                </div>
              );

            })()}


            {/* Weitere Anzahlungen */}
            <div className="pt-4 mt-4 border-t border-border space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold tracking-wide">Weitere Anzahlungen</h3>
                <span className="text-xs text-muted-foreground">{additionalDeposits.length} Eintrag(e)</span>
              </div>

              {additionalDeposits.length === 0 ? (
                <p className="text-xs text-muted-foreground">Keine weiteren Anzahlungen erfasst.</p>
              ) : (
                <div className="space-y-2">
                  {additionalDeposits.map(d => (
                    <div key={d.id} className="flex items-center gap-3 rounded-md border border-border bg-secondary/40 px-3 py-2">
                      <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                        <div>
                          <div className="text-[10px] uppercase text-muted-foreground">Betrag</div>
                          <div className="font-semibold">{Number(d.amount).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €</div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase text-muted-foreground">Datum</div>
                          <div>{new Date(d.booking_date).toLocaleDateString('de-DE')}</div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase text-muted-foreground">Geleistet</div>
                          {canWriteDeposit ? (
                            <Select value={d.geleistet ? 'ja' : 'nein'} onValueChange={v => toggleDepositGeleistet(d.id, v === 'ja')}>
                              <SelectTrigger className="h-8 bg-secondary border-border mt-1">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="ja">Ja</SelectItem>
                                <SelectItem value="nein">Nein</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : (
                            <div className={d.geleistet ? 'text-emerald-400 font-semibold' : 'text-muted-foreground'}>{d.geleistet ? 'Ja' : 'Nein'}</div>
                          )}
                        </div>
                        <div className="truncate">
                          <div className="text-[10px] uppercase text-muted-foreground">Notiz</div>
                          <div className="truncate" title={d.note || ''}>{d.note || '—'}</div>
                        </div>
                      </div>
                      {isAdmin && (
                        <Button variant="ghost" size="icon" onClick={() => deleteAdditionalDeposit(d.id)} className="h-8 w-8 text-destructive hover:text-destructive">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {canWriteDeposit && (
                <div className="rounded-md border border-dashed border-border p-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <Label className="text-xs text-muted-foreground">Betrag *</Label>
                      <Input type="number" step="0.01" value={newAddAmount} onChange={e => setNewAddAmount(e.target.value)} placeholder="0,00" className="bg-secondary border-border mt-1" />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Datum *</Label>
                      <Input type="date" value={newAddDate} onChange={e => setNewAddDate(e.target.value)} className="bg-secondary border-border mt-1" />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Geleistet</Label>
                      <Select value={newAddGeleistet} onValueChange={v => setNewAddGeleistet(v as 'ja' | 'nein')}>
                        <SelectTrigger className="bg-secondary border-border mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ja">Ja</SelectItem>
                          <SelectItem value="nein">Nein</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Notiz</Label>
                      <Input value={newAddNote} onChange={e => setNewAddNote(e.target.value)} placeholder="optional" className="bg-secondary border-border mt-1" />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <Button size="sm" onClick={addAdditionalDeposit} disabled={addingDeposit} className="gold-gradient text-primary-foreground">
                      {addingDeposit ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
                      Anzahlung hinzufügen
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Financing Tab */}
      {activeTab === 'financing' && id && (
        <BankFinancingTab orderId={id} />
      )}

      {/* Einkauf AT Tab */}
      {activeTab === 'at_purchase' && id && canSeeAtPurchase && (
        <AtPurchaseTab orderId={id} />
      )}

      {/* Freigabe AT Tab */}
      {activeTab === 'at_approval' && id && canSeeAtApproval && (
        <AtApprovalTab orderId={id} />
      )}

      {activeTab === 'freigaben' && id && (
        <DeliveryApprovalPanel orderId={id} orderNumber={order?.order_number} />
      )}

      {activeTab === 'lieferstatus' && id && (
        <OrderDeliveryStatusPanel orderId={id} />
      )}

      {/* Packages Tab */}
      {activeTab === 'packages' && (
        <div className="rounded-xl border border-border bg-card p-6 card-glow">
          <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2 mb-4">
            <Truck className="w-4 h-4 text-primary" /> Pakete & Sendungen
          </h2>
          {packages.length === 0 ? (
            <div className="text-center py-8">
              <Inbox className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <p className="text-muted-foreground">Keine Pakete vorhanden.</p>
              <p className="text-xs text-muted-foreground mt-1">Pakete werden täglich um 23:32 aus Zoho Books synchronisiert.</p>
            </div>
          ) : (
            <div className="overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Paket-Nr.</TableHead>
                    <TableHead>Sendung</TableHead>
                    <TableHead>Menge</TableHead>
                    <TableHead>Datum</TableHead>
                    <TableHead>Versand</TableHead>
                    <TableHead>Lieferung</TableHead>
                    <TableHead>Carrier</TableHead>
                    <TableHead>Tracking</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {packages.map((p: any) => {
                    const so = p.shipment_order || {};
                    const tracking = p.tracking_number || so.tracking_number;
                    const trackingUrl = so.tracking_url;
                    const status = (p.shipment_status || p.status || '').toString();
                    return (
                      <TableRow key={p.package_id}>
                        <TableCell className="font-medium text-foreground">{p.package_number || '—'}</TableCell>
                        <TableCell className="text-muted-foreground">{p.shipment_number || '—'}</TableCell>
                        <TableCell className="text-right">{p.quantity != null ? Number(p.quantity).toLocaleString('de-DE') : '—'}</TableCell>
                        <TableCell className="text-muted-foreground">{p.date ? new Date(p.date).toLocaleDateString('de-DE') : '—'}</TableCell>
                        <TableCell className="text-muted-foreground">{p.shipment_date ? new Date(p.shipment_date).toLocaleDateString('de-DE') : '—'}</TableCell>
                        <TableCell className="text-muted-foreground">{so.delivery_date_with_time || so.delivery_date || '—'}</TableCell>
                        <TableCell className="text-muted-foreground">{p.carrier || p.delivery_method || '—'}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {tracking ? (
                            trackingUrl ? <a href={trackingUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">{tracking}</a> : tracking
                          ) : '—'}
                        </TableCell>
                        <TableCell>
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium capitalize ${
                            status === 'delivered' ? 'bg-emerald-500/10 text-emerald-400' :
                            status === 'shipped' ? 'bg-blue-500/10 text-blue-400' :
                            'bg-muted text-muted-foreground'
                          }`}>
                            {status === 'delivered' ? 'Geliefert' : status === 'shipped' ? 'Versendet' : (status || '—')}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'confirmation' && (
        <OrderConfirmationTab order={order} customer={customer} items={items} />
      )}

      {activeTab === 'lieferschein' && (
        lieferscheinSkipsRelease(hasRole) || deliveryRelease.released ? (
          <DeliveryNoteTab order={order} customer={customer} items={items} onReload={loadAll} />
        ) : deliveryRelease.loading ? null : (
          <DeliveryReleaseGuard missing={deliveryRelease.missing} onOpenApprovals={() => setActiveTab('freigaben')} />
        )
      )}

      {activeTab === 'auftragsbestaetigung' && id && (
        <AuftragsbestaetigungTab
          orderId={id}
          customerId={order?.customer_id ?? null}
          customerEmail={customer?.email ?? null}
        />
      )}

      {activeTab === 'az_invoice' && (
        <AzInvoiceTab order={order} customer={customer} items={items} onReload={loadAll} />
      )}

      {activeTab === 'mediapaket' && id && (
        <MediapaketOrderTab orderId={id} customerId={order?.customer_id ?? null} />
      )}

      {activeTab === 'social_fragebogen' && id && (
        <SocialOnboardingOrderTab orderId={id} customerId={order?.customer_id ?? null} />
      )}

      {activeTab === 'alixdocs' && id && (
        <AlixDocsPanel orderId={id} customerId={order?.customer_id ?? null} orderNumber={order?.order_number} />
      )}

      {activeTab === 'docwizard' && id && (
        <OrderDocumentsWizard
          orderId={id}
          orderNumber={order?.order_number || ''}
          customerId={order?.customer_id ?? null}
          customerName={(customer as any)?.customer_name ?? (customer as any)?.company_name ?? null}
          onRunStep={(step) => {
            if (step === 'sepa') sepaRef.current?.trigger();
            else if (step === 'mietkauf') mietkaufRef.current?.open();
            else ratenplanRef.current?.open();
          }}
        />
      )}






      {activeTab === 'notes' && (
        <div className="space-y-4">
          {canAddNote && (
            <div className="rounded-xl border border-border bg-card p-4 card-glow">
              <h3 className="text-sm font-medium text-foreground mb-3">Neue Notiz</h3>
              <div className="flex gap-3 mb-3">
                <Select value={newNoteType} onValueChange={setNewNoteType}>
                  <SelectTrigger className="w-40 bg-secondary border-border">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="general">Allgemein</SelectItem>
                    <SelectItem value="internal">Intern</SelectItem>
                    <SelectItem value="customer">Kunde</SelectItem>
                    <SelectItem value="status">Status</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Textarea
                placeholder="Notiz eingeben..."
                value={newNote}
                onChange={e => setNewNote(e.target.value)}
                className="bg-secondary border-border mb-3"
                rows={3}
              />
              <Button onClick={submitNote} disabled={!newNote.trim() || submitting} size="sm" className="gold-gradient text-primary-foreground">
                <Send className="w-4 h-4 mr-2" /> {submitting ? 'Speichern...' : 'Notiz hinzufügen'}
              </Button>
            </div>
          )}

          {generalNotes.length === 0 ? (
            <div className="rounded-xl border border-border bg-card p-8 text-center card-glow">
              <Inbox className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <p className="text-muted-foreground">Keine Notizen vorhanden.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {generalNotes.map(n => (
                <div key={n.id} className="rounded-xl border border-border bg-card p-4 card-glow">
                  <div className="flex items-start justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary capitalize">{n.note_type || 'general'}</span>
                      <span className="text-xs text-muted-foreground">{new Date(n.created_at).toLocaleString('de-DE')}</span>
                    </div>
                    {(n.created_by === user?.id || isAdmin) && canWrite && editNoteId !== n.id && (
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-foreground" onClick={() => { setEditNoteId(n.id); setEditNoteText(n.note_text); }}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                  {editNoteId === n.id ? (
                    <div>
                      <Textarea value={editNoteText} onChange={e => setEditNoteText(e.target.value)} className="bg-secondary border-border mb-2" rows={3} />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={saveEditNote} className="gold-gradient text-primary-foreground"><Check className="w-3.5 h-3.5 mr-1" /> Speichern</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditNoteId(null)}><X className="w-3.5 h-3.5 mr-1" /> Abbrechen</Button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-foreground whitespace-pre-wrap">{n.note_text}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* E-Mails Tab */}
      {activeTab === 'emails' && (
        <div>
          {canWrite && (
            <div className="rounded-xl border border-border bg-card p-4 card-glow mb-4 flex items-center justify-between gap-4 flex-wrap">
              <div className="text-sm text-muted-foreground">
                Sendet die Voravisierungs-E-Mail an <span className="font-medium text-foreground">{customer?.email || '— keine Kunden-E-Mail —'}</span>. Inhalt unter Operation → E-Mail Vorlagen anpassbar.
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={sendingEmail || !customer?.email}
                  onClick={async () => {
                    setSendingEmail(true);
                    const r = await sendCustomerShippingNotice(order.id, undefined, 'manuell', 'customer_in_transit');
                    setSendingEmail(false);
                    if (r.ok) { toast.success(r.message); loadAll(); }
                    else toast.error(r.message);
                  }}
                >
                  {sendingEmail ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Truck className="w-4 h-4 mr-2" />}
                  Status TRANSFER senden
                </Button>
                <Button
                  size="sm"
                  disabled={sendingEmail || !customer?.email}
                  onClick={async () => {
                    setSendingEmail(true);
                    const r = await sendCustomerShippingNotice(order.id, undefined, 'manuell', 'customer_shipping_notice');
                    setSendingEmail(false);
                    if (r.ok) { toast.success(r.message); loadAll(); }
                    else toast.error(r.message);
                  }}
                  className="gold-gradient text-primary-foreground"
                >
                  {sendingEmail ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Mail className="w-4 h-4 mr-2" />}
                  E-Mail an Kunde senden
                </Button>
              </div>

            </div>
          )}

          {/* E-Mail-Status Übersicht */}
          {(() => {
            const primaryLogs = emailLogs.filter(l => {
              const role = (l.metadata as any)?.role;
              return !role || role === 'primary';
            });
            const latest = primaryLogs[0] || emailLogs[0] || null;
            const isFailed = (s: string | null) => {
              const v = (s || '').toLowerCase();
              return v === 'failed' || v === 'bounced' || v === 'error';
            };
            const lastFailed = emailLogs.find(l => isFailed(l.status)) || null;
            const KNOWN_KEYS = [
              'customer_warehouse_received',
              'customer_warehouse_prepared',
              'customer_in_production',
              'customer_in_transit',
              'customer_shipping_notice',
              'customer_delivered',
            ] as const;
            type TplKey = typeof KNOWN_KEYS[number];
            const resolveTemplateKey = (l: any): TplKey => {
              const idk: string = l?.metadata?.idempotency_key || '';
              const found = KNOWN_KEYS.find(k => idk.startsWith(k + '-'));
              if (found) return found;
              const tpl: string = (l?.template || '').toLowerCase();
              if (tpl.includes('production')) return 'customer_in_production';
              if (tpl.includes('transit')) return 'customer_in_transit';
              if (tpl.includes('prepared')) return 'customer_warehouse_prepared';
              if (tpl.includes('delivered')) return 'customer_delivered';
              if (tpl.includes('received') || tpl.includes('warehouse')) return 'customer_warehouse_received';
              return 'customer_shipping_notice';
            };
            const handleResend = async (l: any) => {
              if (!order || resendingId) return;
              setResendingId(l.id);
              try {
                const key = resolveTemplateKey(l);
                const r = await sendCustomerShippingNotice(order.id, undefined, 'manuell', key);
                if (r.ok) { toast.success(`Erneut versendet: ${r.message}`); loadAll(); }
                else toast.error(`Fehler beim erneuten Versand: ${r.message}`);
              } catch (e: any) {
                toast.error(e?.message || 'Unbekannter Fehler beim erneuten Versand');
              } finally {
                setResendingId(null);
              }
            };
            const statusStyle = (s: string | null) => {
              const v = (s || '').toLowerCase();
              if (v === 'sent' || v === 'delivered') return 'bg-emerald-500/10 text-emerald-500 border-emerald-500/40';
              if (v === 'failed' || v === 'bounced' || v === 'error') return 'bg-red-500/10 text-red-500 border-red-500/40';
              if (v === 'queued' || v === 'sending') return 'bg-amber-500/10 text-amber-500 border-amber-500/40';
              return 'bg-muted text-muted-foreground border-border';
            };
            const errorReason = latest ? ((latest.metadata as any)?.error || (latest.metadata as any)?.error_message || null) : null;
            return (
              <div className="rounded-xl border border-border bg-card p-4 card-glow mb-4">
                <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-primary" />
                    <h3 className="font-semibold text-foreground">E-Mail-Status</h3>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    {lastFailed && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={resendingId === lastFailed.id}
                        onClick={() => handleResend(lastFailed)}
                        className="h-7 text-xs border-red-500/40 text-red-500 hover:bg-red-500/10"
                      >
                        {resendingId === lastFailed.id ? 'Sende…' : 'Letzten Fehlversuch erneut senden'}
                      </Button>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {emailNotes.length} Notiz(en) · {emailLogs.length} Send-Log-Eintrag(e)
                    </div>
                  </div>
                </div>
                {!latest ? (
                  <div className="text-sm text-muted-foreground">
                    Bisher wurde keine E-Mail für diesen Auftrag versendet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium border ${statusStyle(latest.status)}`}>
                        {latest.status || 'unbekannt'}
                      </span>
                      <span className="text-muted-foreground">{latest.template || '—'}</span>
                      <span className="text-muted-foreground">→</span>
                      <span className="font-medium text-foreground">{latest.recipient_email || '—'}</span>
                      <span className="text-xs text-muted-foreground">
                        {new Date(latest.sent_at || latest.created_at).toLocaleString('de-DE')}
                      </span>
                    </div>
                    {latest.subject && <div className="text-xs text-muted-foreground truncate">Betreff: {latest.subject}</div>}
                    {errorReason && (
                      <div className="text-xs text-red-500 bg-red-500/5 border border-red-500/20 rounded px-2 py-1">
                        Fehler: {String(errorReason)}
                      </div>
                    )}
                  </div>
                )}

                {emailLogs.length > 0 && (
                  <details className="mt-3">
                    <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground">
                      Alle Versand-Versuche anzeigen ({emailLogs.length})
                    </summary>
                    <div className="mt-2 border rounded-lg overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/30">
                          <tr className="text-left">
                            <th className="px-2 py-1.5 font-medium">Zeit</th>
                            <th className="px-2 py-1.5 font-medium">Empfänger</th>
                            <th className="px-2 py-1.5 font-medium">Template</th>
                            <th className="px-2 py-1.5 font-medium">Rolle</th>
                            <th className="px-2 py-1.5 font-medium">Status</th>
                            <th className="px-2 py-1.5 font-medium text-right">Aktion</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {emailLogs.map(l => (
                            <tr key={l.id} className="hover:bg-muted/20">
                              <td className="px-2 py-1.5 text-muted-foreground whitespace-nowrap">
                                {new Date(l.sent_at || l.created_at).toLocaleString('de-DE')}
                              </td>
                              <td className="px-2 py-1.5 truncate max-w-[220px]">{l.recipient_email || '—'}</td>
                              <td className="px-2 py-1.5 text-muted-foreground truncate max-w-[180px]">{l.template || '—'}</td>
                              <td className="px-2 py-1.5 text-muted-foreground">{(l.metadata as any)?.role || '—'}</td>
                              <td className="px-2 py-1.5">
                                <span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium border ${statusStyle(l.status)}`}>
                                  {l.status || '—'}
                                </span>
                              </td>
                              <td className="px-2 py-1.5 text-right">
                                {isFailed(l.status) && (
                                  <button
                                    type="button"
                                    disabled={resendingId === l.id}
                                    onClick={() => handleResend(l)}
                                    className="text-[11px] px-2 py-0.5 rounded border border-red-500/40 text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                                  >
                                    {resendingId === l.id ? '…' : 'Erneut senden'}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                )}
              </div>
            );
          })()}

          {emailNotes.length === 0 ? (
            <div className="rounded-xl border border-border bg-card p-8 text-center card-glow">
              <Inbox className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <p className="text-muted-foreground">Noch keine E-Mails an den Kunden versendet.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {emailNotes.map(n => (
                <div key={n.id} className="rounded-xl border border-border bg-card p-4 card-glow">
                  <div className="flex items-center gap-2 mb-2">
                    <Mail className="w-4 h-4 text-primary" />
                    <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary">E-Mail</span>
                    <span className="text-xs text-muted-foreground">{new Date(n.created_at).toLocaleString('de-DE')}</span>
                  </div>
                  <pre className="text-sm text-foreground whitespace-pre-wrap font-sans">{n.note_text}</pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SMS Versand Tab */}
      {activeTab === 'sms' && customer && (
        <CustomerSmsTab customer={customer} orderId={order.id} />
      )}



      {/* History Tab */}
      {activeTab === 'history' && (
        <div>
          {history.length === 0 ? (
            <div className="rounded-xl border border-border bg-card p-8 text-center card-glow">
              <Inbox className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
              <p className="text-muted-foreground">Keine Statusänderungen vorhanden.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {history.map(h => (
                <div key={h.id} className="rounded-xl border border-border bg-card p-4 card-glow flex items-start gap-4">
                  <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <History className="w-4 h-4 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {h.old_status && (
                        <>
                          <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground">{h.old_status}</span>
                          <span className="text-muted-foreground">→</span>
                        </>
                      )}
                      <StatusBadge status={h.new_status} />
                    </div>
                    {h.change_note && <p className="text-sm text-muted-foreground mt-1">{h.change_note}</p>}
                    <p className="text-xs text-muted-foreground mt-1">{new Date(h.created_at).toLocaleString('de-DE')}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Raw Data Tab (Admin only) */}
      {activeTab === 'raw' && isAdmin && (
        <div className="rounded-xl border border-border bg-card p-6 card-glow">
          <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2 mb-4">
            <Shield className="w-4 h-4 text-primary" /> Rohdaten
          </h2>
          <pre className="text-xs text-muted-foreground bg-secondary rounded-lg p-4 overflow-auto max-h-96 whitespace-pre-wrap">
            {order.raw_data ? JSON.stringify(order.raw_data, null, 2) : 'Keine Rohdaten vorhanden.'}
          </pre>
        </div>
      )}

      {editOpen && order && (
        <OrderEditDialog order={order} open onClose={() => setEditOpen(false)} onSaved={loadAll} />
      )}
      {fullEditOpen && order && hasRole('Super Admin') && (
        <OrderFullEditDialog order={order} open onClose={() => setFullEditOpen(false)} onSaved={loadAll} />
      )}
      {itemsEditOpen && order && (
        <OrderItemsEditDialog
          orderId={order.id}
          orderNumber={order.order_number}
          open
          onClose={() => setItemsEditOpen(false)}
          onSaved={loadAll}
        />
      )}
      {editItem && order && hasRole('Super Admin') && (
        <OrderSingleItemEditDialog
          item={editItem}
          orderId={order.id}
          open
          onClose={() => setEditItem(null)}
          onSaved={loadAll}
        />
      )}

      {deferOpen && order && (
        <OrderDeferDialog order={order} open onClose={() => setDeferOpen(false)} onSaved={loadAll} />
      )}
      {changeRequestOpen && order && (
        <OrderChangeRequestDialog order={order} open onClose={() => setChangeRequestOpen(false)} />
      )}
    </div>
  );
}
