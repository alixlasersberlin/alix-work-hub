import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FilePlus, Plus, Trash2, Search, Loader2, FileDown, Inbox, ChevronDown, Pencil, Save, X, UserPlus, CheckCircle2, CalendarIcon, Zap, ArrowLeft, ArrowUp, ArrowDown } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { isSalesPortalPath } from '@/lib/sales/portal-navigation';
import { toast } from 'sonner';
import jsPDF from 'jspdf';
import { createPDF } from '@/lib/pdf-utils';
import autoTable from 'jspdf-autotable';
import templateAsset from '@/assets/angebot-template.jpg.asset.json';
import alixLogoAsset from '@/assets/alix-logo-gold-angebot.png.asset.json';
import { upsertOffer, getOffer, updateOfferStatus } from '@/lib/offers-store';
import { peekNumber, nextNumber, ensureCaseNumber } from '@/lib/number-ranges';
import { useAuth } from '@/hooks/useAuth';
import { useOfferAutosave } from '@/hooks/useOfferAutosave';
import { KatalogPickerDialog, type KatalogPickResult } from '@/components/catalog/KatalogPickerDialog';
import { BookOpen } from 'lucide-react';
import { downloadStampedPdf } from '@/lib/facsimile/jsPdfHelpers';
import { DeviceConfigDialog, type DeviceConfigTarget } from '@/components/producthub/DeviceConfigDialog';
import { deviceConfigLines, deviceConfigComplete, type DeviceConfig } from '@/lib/producthub/deviceConfig';
import { PH_PRICE_COUNTRIES, readCountryPrice, uvpForPower, type PhCountryPrice } from '@/lib/producthub/countryPricing';
import { deviceColorPhoto } from '@/lib/producthub/colorImages';
import { moveLine } from '@/lib/sales/reorder-lines';
import { offerFinancePreview } from '@/lib/sales/offer-finance-preview';
import { calcLineDiscount, hasAnyLineDiscount, lineDiscountLabel, orderItemDiscountFields } from '@/lib/sales/line-discount';
import { orderPurchasePrice } from '@/lib/sales/order-purchase-price';
import LineDiscountInput from '@/components/sales/LineDiscountInput';
import { TenantConfirm } from '@/components/TenantConfirm';
import { tenantCreationBlock, tenantLabel } from '@/lib/tenant-lock';
import { germanCustomerDraft } from '@/lib/sales/austria-offer-transfer';
import { AustriaOfferTransfer } from '@/components/sales/AustriaOfferTransfer';
import InstallmentPlanDialog from '@/components/InstallmentPlanDialog';
import MietkaufDialog from '@/components/MietkaufDialog';





type LineItem = {
  id: string;
  item_id?: string;
  name: string;
  description: string;
  sku: string;
  quantity: number;
  rate: number;
  tax_percentage: number;
  // Positionsrabatt vom Einzelpreis: Prozent oder Betrag je Stück
  discount_mode?: 'pct' | 'eur';
  discount_value?: number;
  snapshot_id?: string;
  long_text?: string;
  image_url?: string;
  // Gerätekonfiguration (Snapshot je Position, aus dem Product Hub)
  ph_product_id?: string | null;
  ph_product_name?: string | null;
  product_image_url?: string | null;

  device_color?: string | null;
  ral_color_code?: string | null;
  laser_module_power?: string | null;
  config_colors?: string[];
  config_powers?: string[];
};

// Kunden-/Artikellisten werden 10 Min. im Speicher gehalten, damit nicht jedes
// Öffnen eines Angebots die komplette Liste erneut vom Server lädt.
const LIST_TTL_MS = 10 * 60 * 1000;
const listCache = new Map<string, { at: number; promise: Promise<any[]> }>();
function cachedList(key: string, loader: () => Promise<any[]>): Promise<any[]> {
  const hit = listCache.get(key);
  if (hit && Date.now() - hit.at < LIST_TTL_MS) return hit.promise;
  const promise = loader().then((rows) => {
    if (rows.length === 0) listCache.delete(key);
    return rows;
  }).catch((e) => { listCache.delete(key); throw e; });
  listCache.set(key, { at: Date.now(), promise });
  return promise;
}


const newLine = (): LineItem => ({
  id: crypto.randomUUID(),
  name: '',
  description: '',
  sku: '',
  quantity: 1,
  rate: 0,
  tax_percentage: 19,
  discount_mode: 'pct',
  discount_value: 0,
});

const LEAD_SOURCES = ['ChatGPT', 'Google', 'Instagram', 'Facebook', 'Empfehlung', 'Vermittlung', 'Sonstiges'];

export default function AngebotErstellen() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const portal = isSalesPortalPath(location.pathname);
  const returnLead = searchParams.get('lead') || searchParams.get('returnLead');
  const offersReturn = portal ? (returnLead ? `/meine-leads/akte/${encodeURIComponent(returnLead)}` : '/meine-leads/angebote') : '/verkauf/angebote';
  const sofortMode = searchParams.get('mode') === 'sofort';
  const { roles, user } = useAuth();
  // Admin + Super Admin dürfen Angebote selbst bestätigen/signieren und in einen Auftrag wandeln
  const SELF_SIGN_EMAILS = ['k.trinh@alix-operation.de'];
  const isSelfSigner = SELF_SIGN_EMAILS.includes((user?.email ?? '').toLowerCase());
  const isSuperAdmin = (roles ?? []).some((r: any) => {
    const n = typeof r === 'string' ? r : r?.name;
    return n === 'Super Admin' || n === 'Admin';
  }) || isSelfSigner;

  const isAdmin = (roles ?? []).some((r: any) => {
    const n = typeof r === 'string' ? r : r?.name;
    return n === 'Super Admin' || n === 'Admin';
  });
  const [existingApproval, setExistingApproval] = useState<'pending' | 'approved' | 'rejected' | null>(null);
  const isLockedForEdit = !isAdmin && existingApproval !== null && existingApproval !== 'approved';
  const [confirming, setConfirming] = useState(false);
  const [creatingSignLink, setCreatingSignLink] = useState(false);
  const [signLink, setSignLink] = useState('');
  const [tenantConfirmed, setTenantConfirmed] = useState(false);
  const [customers, setCustomers] = useState<any[]>([]);

  const [items, setItems] = useState<any[]>([]);
  const [customerId, setCustomerId] = useState<string>('');
  // Jeder Kundenwechsel verlangt eine neue Mandantenbestätigung.
  useEffect(() => { setTenantConfirmed(false); }, [customerId]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [remoteItems, setRemoteItems] = useState<any[]>([]);
  const [itemSearching, setItemSearching] = useState(false);
  const [itemListOpen, setItemListOpen] = useState(false);

  const [offerNumber, setOfferNumber] = useState(`${sofortMode ? 'AUF' : 'ANG'}-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`);
  const [caseNumber, setCaseNumber] = useState<string | null>(null);
  // Synchroner Spiegel der Vorgangs-Stammnummer: State-Updates sind innerhalb
  // desselben Ticks noch nicht sichtbar (Sofortauftrag zog sonst eine eigene AB-Nummer).
  const caseNumberRef = useRef<string | null>(null);
  useEffect(() => { caseNumberRef.current = caseNumber; }, [caseNumber]);
  const [offerDate, setOfferDate] = useState(new Date().toISOString().slice(0, 10));
  const [validUntil, setValidUntil] = useState('');
  const [salesAdvisor, setSalesAdvisor] = useState('');
  const [leadSource, setLeadSource] = useState('');
  const [linkedLeadId, setLinkedLeadId] = useState<string | null>(null);
  const [deliveryWeek, setDeliveryWeek] = useState(() => {
    // Default: aktuelle KW + 4 Wochen im ISO-Format YYYY-Www
    const d = new Date();
    d.setDate(d.getDate() + 28);
    // ISO week calculation
    const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNr = (target.getUTCDay() + 6) % 7;
    target.setUTCDate(target.getUTCDate() - dayNr + 3);
    const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
    const weekNr = 1 + Math.round(((target.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
    return `${target.getUTCFullYear()}-W${String(weekNr).padStart(2, '0')}`;
  });
  const [specialOffer, setSpecialOffer] = useState('');
  const [notes, setNotes] = useState('');
  const [includeAppendix, setIncludeAppendix] = useState(true);
  const [step, setStep] = useState(1);
  const [stepSaving, setStepSaving] = useState(false);

  const [lines, setLines] = useState<LineItem[]>([newLine()]);
  const [katalogPickerOpen, setKatalogPickerOpen] = useState(false);
  const [pendingSnapshotIds, setPendingSnapshotIds] = useState<string[]>([]);

  // Zahlungsberechnung
  const [payType, setPayType] = useState<'Direktkauf' | 'Ratenzahlung' | 'Leasing' | 'Mietkauf' | 'Miete' | 'Alix Flex' | 'Alix Smart Impulse'>('Direktkauf');
  const [payPrice, setPayPrice] = useState<string>('');
  const [payDown, setPayDown] = useState<string>('');
  const [payDiscount, setPayDiscount] = useState<string>('');
  const [payDiscountMode, setPayDiscountMode] = useState<'eur' | 'pct'>('eur');
  // Preiseingabe: 'gross' = Einzelpreise sind Bruttopreise (inkl. MwSt), 'net' = Nettopreise
  const [priceMode, setPriceMode] = useState<'gross' | 'net'>('gross');

  const [payTerm, setPayTerm] = useState<number>(24);
  const [payRate, setPayRate] = useState<string>('');
  // Rabatt in € oder % (bei Alix Flex / Direktkauf)
  const discountAmount = (() => {
    const v = parseFloat(payDiscount) || 0;
    const p = parseFloat(payPrice) || 0;
    return payDiscountMode === 'pct' ? Math.max(0, (p * v) / 100) : Math.max(0, v);
  })();
  const discountApplies = payType === 'Direktkauf' || payType === 'Alix Flex';
  const activeDiscount = discountApplies ? discountAmount : 0;
  const [loading, setLoading] = useState(true);
  const [editorReady, setEditorReady] = useState(false);
  const [existingStatus, setExistingStatus] = useState('draft');
  const saveInFlight = useRef(false);

  // ── Automatische Zwischenspeicherung (Entwurf im Browser) ──────────────
  const draftKey = `alix_offer_draft_v1:${searchParams.get('edit') || searchParams.get('lead') || (sofortMode ? 'new-sofort' : 'new')}`;
  const draftRestoreOffered = useRef(false);
  const draftReady = useRef(false);
  useEffect(() => {
    if (loading || draftRestoreOffered.current) return;
    draftRestoreOffered.current = true;
    // kurz warten, bis Edit/Handoff-Daten gesetzt sind
    window.setTimeout(() => {
      draftReady.current = true;
      try {
        const raw = localStorage.getItem(draftKey);
        if (!raw) return;
        const d = JSON.parse(raw);
        if (!d?.savedAt || Date.now() - d.savedAt > 14 * 86400000) { localStorage.removeItem(draftKey); return; }
        const hasContent = d.customerId || (d.lines || []).some((l: any) => l.name) || d.notes;
        if (!hasContent) return;
        const when = new Date(d.savedAt).toLocaleString('de-DE');
        toast.info(`Ungespeicherter Entwurf vom ${when} gefunden.`, {
          duration: 30000,
          action: { label: 'Wiederherstellen', onClick: () => {
            if (typeof d.linkedLeadId === 'string') setLinkedLeadId(d.linkedLeadId);
            if (d.customerId) setCustomerId(d.customerId);
            if (Array.isArray(d.lines) && d.lines.length) setLines(d.lines);
            if (d.offerDate) setOfferDate(d.offerDate);
            setValidUntil(d.validUntil ?? ''); setSalesAdvisor(d.salesAdvisor ?? ''); setLeadSource(d.leadSource ?? '');
            if (d.deliveryWeek) setDeliveryWeek(d.deliveryWeek);
            setSpecialOffer(d.specialOffer ?? ''); setNotes(d.notes ?? '');
            if (typeof d.includeAppendix === 'boolean') setIncludeAppendix(d.includeAppendix);
            if (d.payType) setPayType(d.payType);
            setPayPrice(d.payPrice ?? ''); setPayDown(d.payDown ?? ''); setPayDiscount(d.payDiscount ?? '');
            if (d.payDiscountMode) setPayDiscountMode(d.payDiscountMode);
            if (d.priceMode) setPriceMode(d.priceMode);
            if (d.payTerm) setPayTerm(d.payTerm);
            setPayRate(d.payRate ?? '');
            if (d.step) setStep(d.step);
            toast.success('Entwurf wiederhergestellt');
          } },
          cancel: { label: 'Verwerfen', onClick: () => localStorage.removeItem(draftKey) },
        });
      } catch { /* ignore */ }
    }, 1500);
  }, [loading]);

  useEffect(() => {
    if (!draftReady.current) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(draftKey, JSON.stringify({
          savedAt: Date.now(), customerId, lines, offerDate, validUntil, salesAdvisor, leadSource, linkedLeadId, deliveryWeek,
          specialOffer, notes, includeAppendix, payType, payPrice, payDown, payDiscount, payDiscountMode,
          priceMode, payTerm, payRate, step,
        }));
      } catch { /* Speicher voll – ignorieren */ }
    }, 800);
    return () => window.clearTimeout(t);
  }, [customerId, lines, offerDate, validUntil, salesAdvisor, leadSource, linkedLeadId, deliveryWeek, specialOffer, notes, includeAppendix, payType, payPrice, payDown, payDiscount, payDiscountMode, priceMode, payTerm, payRate, step]);

  const [leadsOpen, setLeadsOpen] = useState(false);
  const [leads, setLeads] = useState<any[]>([]);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [leadSearch, setLeadSearch] = useState('');

  // Neuer Kunde Dialog
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [newCustomerSaving, setNewCustomerSaving] = useState(false);
  const [austriaTransfer, setAustriaTransfer] = useState<{ id: string; shipping_address: any } | null>(null);
  const [transferConfirmed, setTransferConfirmed] = useState(false);
  const [newCustomer, setNewCustomer] = useState({
    company_name: '', contact_name: '', email: '', phone: '',
    ba_address: '', ba_street2: '', ba_zip: '', ba_city: '', ba_country: 'Deutschland',
  });
  const newCustomerAutocompleteKey = useMemo(() => Math.random().toString(36).slice(2), []);
  const noAutofillInputProps = (field: string) => ({
    id: `nc-${field}-${newCustomerAutocompleteKey}`,
    name: `nc-${field}-${newCustomerAutocompleteKey}`,
    autoComplete: 'new-password',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
    'data-1p-ignore': 'true',
    'data-lpignore': 'true',
    'data-bwignore': 'true',
    'data-form-type': 'other',
  } as const);

  async function createNewCustomer() {
    if (newCustomerSaving) return;
    if (austriaTransfer && (!transferConfirmed || austriaTransfer.id !== customerId)) {
      toast.error('Bitte die deutsche Neuanlage für den ausgewählten Austria-Kunden bestätigen.'); return;
    }
    if (!newCustomer.company_name && !newCustomer.contact_name) {
      toast.error('Bitte Firma oder Name angeben.');
      return;
    }
    setNewCustomerSaving(true);
    try {
    const ba = {
      address: newCustomer.ba_address || null,
      street2: newCustomer.ba_street2 || null,
      zip: newCustomer.ba_zip || null,
      city: newCustomer.ba_city || null,
      country: newCustomer.ba_country || null,
    };
    // Vorgangs-Stammnummer zuerst ziehen – die Kundennummer teilt sich diese
    // Basis mit Angebot/Auftrag/Rechnung, es unterscheidet sich nur der Prefix.
    const cn = await ensureCaseNumber(austriaTransfer ? null : caseNumber);
    if (!austriaTransfer && cn && cn !== caseNumber) setCaseNumber(cn);
    const effectiveCase = cn || (austriaTransfer ? null : caseNumber);
    const customerNr = await nextNumber(
      'customer',
      () => `manual-${crypto.randomUUID()}`,
      { caseNumber: effectiveCase },
    );
    const payload: any = {
      company_name: newCustomer.company_name || newCustomer.contact_name,
      contact_name: newCustomer.contact_name || null,
      email: newCustomer.email || null,
      phone: newCustomer.phone || null,
      billing_address: ba,
      shipping_address: austriaTransfer?.shipping_address || ba,
      source_system: 'manual',
      external_customer_id: customerNr,
    };
    const { data, error } = await supabase.from('customers').insert(payload).select('*').single();
    setNewCustomerSaving(false);
    if (error) { toast.error('Anlegen fehlgeschlagen: ' + error.message); return; }
    if (austriaTransfer) {
      // A new identity prevents autosave/signature refresh from overwriting an old offer.
      setOfferNumber(`ANG-${new Date().getFullYear()}-${crypto.randomUUID()}`);
      caseNumberRef.current = effectiveCase;
      setCaseNumber(effectiveCase);
      setExistingApproval(null);
      setExistingStatus('draft');
      setLinkedLeadId(null);
      setSignLink('');
      setTenantConfirmed(false);
      setAustriaTransfer(null);
      setTransferConfirmed(false);
      const nextParams = new URLSearchParams(searchParams);
      for (const key of ['edit', 'lead', 'returnLead', 'customer', 'customerId', 'order', 'invoice']) nextParams.delete(key);
      navigate(`${location.pathname}${nextParams.size ? `?${nextParams}` : ''}`, { replace: true });
      toast.success('Neuer deutscher Vorgang vorbereitet. Bitte Alix Deutschland bestätigen und das neue Angebot speichern.');
    }
    setCustomers(prev => [data, ...prev]);
    setCustomerId(data.id);
    setCustomerSearch('');
    setNewCustomerOpen(false);
    setNewCustomer({
      company_name: '', contact_name: '', email: '', phone: '',
      ba_address: '', ba_street2: '', ba_zip: '', ba_city: '', ba_country: 'Deutschland',
    });
    toast.success(`Kunde angelegt (Kundennr. ${customerNr}).`);
    } catch (error: any) {
      toast.error('Kundenanlage nicht bestätigt: ' + (error?.message || 'Unbekannter Fehler'));
    } finally {
      setNewCustomerSaving(false);
    }
  }


  useEffect(() => {
    async function load() {
      setLoading(true);
      const CHUNK = 1000;
      // Kunden + Artikel werden im HINTERGRUND geladen (nicht blockierend),
      // damit das Angebot sofort erscheint.
      const loadAllCustomers = () => cachedList('customers', async () => {
        const out: any[] = [];
        for (let from = 0; ; from += CHUNK) {
          const { data: chunk, error } = await supabase
            .from('customers')
            .select('id, company_name, contact_name, email, phone, billing_address, shipping_address, external_customer_id, source_system')
            .order('company_name')
            .range(from, from + CHUNK - 1);
          if (error || !chunk || chunk.length === 0) break;
          out.push(...chunk);
          if (chunk.length < CHUNK) break;
        }
        return out;
      });
      const loadAllItems = () => cachedList('items', async () => {
        const out: any[] = [];
        for (let from = 0; ; from += CHUNK) {
          const { data: chunk, error } = await supabase
            .from('zoho_items')
            .select('id, name, sku, description, rate, tax_percentage, unit, image_url')
            .eq('status', 'active')
            .order('name')
            .range(from, from + CHUNK - 1);
          if (error || !chunk || chunk.length === 0) break;
          out.push(...chunk);
          if (chunk.length < CHUNK) break;
        }
        return out;
      });

      const customersPromise = loadAllCustomers();
      customersPromise.then((all) => {
        setCustomers((prev) => {
          const map = new Map<string, any>();
          for (const c of all) map.set(c.id, c);
          for (const p of prev) if (!map.has(p.id)) map.set(p.id, p);
          return Array.from(map.values());
        });
      }).catch(() => {});
      loadAllItems().then((all) => setItems(all)).catch(() => {});

      // Einzelnen Kunden sofort nachladen (damit die Maske nicht auf die Volllast wartet)
      const ensureCustomer = async (id: string) => {
        const { data } = await supabase
          .from('customers')
          .select('id, company_name, contact_name, email, phone, billing_address, shipping_address, external_customer_id, source_system')
          .eq('id', id)
          .maybeSingle();
        if (data) setCustomers((prev) => (prev.some((p) => p.id === data.id) ? prev : [...prev, data]));
      };
      const findInAll = async (predicate: (c: any) => boolean) => {
        const all = await customersPromise;
        return all.find(predicate) || null;
      };

      setLoading(false);




      const params = new URLSearchParams(window.location.search);
      const editKey = params.get('edit');
      const personalLead = params.get('lead');
      if (personalLead) {
        const { data: leadDetail, error: leadError } = await supabase.rpc('ml_detail', { _lead_id: personalLead });
        if (leadError) { toast.error('Lead nicht zugänglich.'); return; }
        const leadData = leadDetail as any;
        setLinkedLeadId(personalLead);
        const source = leadData?.lead;
        if (source?.converted_customer_id) { setCustomerId(source.converted_customer_id); await ensureCustomer(source.converted_customer_id); }
        const info = leadData?.workspace?.offer_information || {};
        if (info.Verkaufspreis) setPayPrice(info.Verkaufspreis);
        if (info.Anzahlung) setPayDown(info.Anzahlung);
        if (info.Rabatt) setPayDiscount(info.Rabatt);
        if (info.Laufzeit && Number(info.Laufzeit)) setPayTerm(Number(info.Laufzeit));
      }

      // Zentraler Nummernkreis: wenn aktiv & Neuanlage, übernehme nächste Vorschau-Nummer
      if (!editKey) {
        try {
          const nr = await peekNumber('offer');
          if (nr) setOfferNumber(nr);
        } catch { /* ignore */ }
      }

      // Edit-Modus: Angebot aus DB laden, wenn ?edit=<offerNumber>
      try {
        if (editKey) {
          let snap: any = await getOffer(editKey);
          if (!snap) {
            // Fallback: alte Daten aus localStorage
            const rawList = localStorage.getItem('alix_angebote_v1');
            const list = rawList ? JSON.parse(rawList) : [];
            snap = list.find((o: any) => o.offerNumber === editKey);
          }
          if (snap) {
            setExistingStatus(snap.status || 'draft');
            if (typeof snap.lead_id === 'string') setLinkedLeadId(snap.lead_id);
            setOfferNumber(snap.offerNumber);
            if (snap.caseNumber) setCaseNumber(snap.caseNumber);
            if (snap.offerDate) setOfferDate(snap.offerDate);
            if (snap.validUntil) setValidUntil(snap.validUntil);
            if (snap.salesAdvisor) setSalesAdvisor(snap.salesAdvisor);
            if ((snap as any).leadSource) setLeadSource((snap as any).leadSource);
            if (snap.deliveryWeek) setDeliveryWeek(snap.deliveryWeek);
            if (snap.specialOffer) setSpecialOffer(snap.specialOffer);
            setExistingApproval((snap.approvalStatus as any) || 'pending');
            if (snap.notes) setNotes(snap.notes);
            if (typeof snap.includeAppendix === 'boolean') setIncludeAppendix(snap.includeAppendix);
            if (snap.customer?.id) { setCustomerId(snap.customer.id); ensureCustomer(snap.customer.id).catch(() => {}); }
            if (snap.priceMode === 'net' || snap.priceMode === 'gross') setPriceMode(snap.priceMode);
            if (Array.isArray(snap.lines) && snap.lines.length > 0) {
              setLines(snap.lines.map((l: any) => ({
                id: l.id || crypto.randomUUID(),
                item_id: l.item_id,
                name: l.name || '',
                description: l.description || '',
                sku: l.sku || '',
                quantity: Number(l.quantity) || 1,
                rate: Number(l.rate) || 0,
                tax_percentage: Number(l.tax_percentage) || 0,
                discount_mode: l.discount_mode === 'eur' ? 'eur' : 'pct',
                discount_value: Number(l.discount_value) || 0,
                snapshot_id: l.snapshot_id,
                long_text: l.long_text,
                image_url: l.image_url,
                // Gerätekonfiguration wiederherstellen
                ph_product_id: l.ph_product_id ?? null,
                ph_product_name: l.ph_product_name ?? null,
                product_image_url: l.product_image_url ?? null,
                device_color: l.device_color ?? null,
                ral_color_code: l.ral_color_code ?? null,
                laser_module_power: l.laser_module_power ?? null,
                config_colors: l.config_colors,
                config_powers: l.config_powers,
              })));
            }
            if (snap.payment) {
              if (snap.payment.type) setPayType(snap.payment.type);
              if (snap.payment.price) setPayPrice(String(snap.payment.price));
              if (snap.payment.down) setPayDown(String(snap.payment.down));
              if (snap.payment.discount) setPayDiscount(String(snap.payment.discount));
              if ((snap.payment as any).discountMode) {
                setPayDiscountMode((snap.payment as any).discountMode);
                if ((snap.payment as any).discountInput != null) setPayDiscount(String((snap.payment as any).discountInput));
              }
              if (snap.payment.term) setPayTerm(Number(snap.payment.term));
              if ((snap.payment as any).rate) setPayRate(String((snap.payment as any).rate));
            }
            toast.info(`Angebot ${snap.offerNumber} geladen – Änderungen mit "Speichern" übernehmen.`);
            return;
          }
        }
      } catch { /* ignore */ }

      // Handoff aus Sales-Lead (SALES MANAGEMENT → Anfragen → "Angebot erstellen")
      try {
        const raw = sessionStorage.getItem('sales_lead_handoff_v1');
        if (raw) {
          const h = JSON.parse(raw);
          sessionStorage.removeItem('sales_lead_handoff_v1');
          if (typeof h.lead_id === 'string') setLinkedLeadId(h.lead_id);
          if (h.customer_id) { setCustomerId(h.customer_id); ensureCustomer(h.customer_id).catch(() => {}); }
          else if (h.customer_email || h.customer_company) {
            const match = await findInAll((cu: any) =>
              (h.customer_email && cu.email?.toLowerCase() === String(h.customer_email).toLowerCase()) ||
              (h.customer_company && cu.company_name === h.customer_company)
            );
            if (match) setCustomerId(match.id);
            else setCustomerSearch(h.customer_company || h.customer_email || '');
          }
          if (h.notes) setNotes(h.notes);
        }
      } catch { /* ignore */ }

      // Handoff aus Ticket ("Angebot erstellen" in der Ticket-Bearbeitungsmaske)
      try {
        const raw = sessionStorage.getItem('ticket_offer_handoff_v1');
        if (raw) {
          const h = JSON.parse(raw);
          sessionStorage.removeItem('ticket_offer_handoff_v1');
          if (h.customer_id) { setCustomerId(h.customer_id); ensureCustomer(h.customer_id).catch(() => {}); }
          else if (h.customer_email || h.customer_company) {
            const match = await findInAll((cu: any) =>
              (h.customer_email && cu.email?.toLowerCase() === String(h.customer_email).toLowerCase()) ||
              (h.customer_company && cu.company_name === h.customer_company)
            );
            if (match) setCustomerId(match.id);
            else setCustomerSearch(h.customer_company || h.customer_email || '');
          }
          if (h.caseNumber) setCaseNumber(h.caseNumber);
          if (h.notes) setNotes((prev: string) => prev ? `${prev}\n${h.notes}` : h.notes);
          toast.info('Kundendaten und Fehlerbeschreibung aus dem Ticket übernommen.');
        }
      } catch { /* ignore */ }

      // Handoff aus Katalog → Portal-Anfragen ("Angebot erstellen")
      try {
        const raw = sessionStorage.getItem('portal_inquiry_handoff_v1');
        if (raw) {
          const h = JSON.parse(raw);
          sessionStorage.removeItem('portal_inquiry_handoff_v1');
          if (h.customer_id) { setCustomerId(h.customer_id); ensureCustomer(h.customer_id).catch(() => {}); }
          if (h.notes) setNotes((prev) => prev ? `${prev}\n${h.notes}` : h.notes);
          if (Array.isArray(h.lines) && h.lines.length) {
            setLines(h.lines.map((l: any) => ({
              id: crypto.randomUUID(),
              item_id: l.item_id,
              name: l.name ?? '',
              description: l.description ?? '',
              sku: l.sku ?? '',
              quantity: Number(l.quantity ?? 1),
              rate: Number(l.rate ?? 0),
              tax_percentage: Number(l.tax_percentage ?? 19),
              discount_mode: l.discount_mode === 'eur' ? 'eur' : 'pct',
              discount_value: Number(l.discount_value ?? 0),
            })));
          }
          if (Array.isArray(h.snapshot_ids) && h.snapshot_ids.length) {
            setPendingSnapshotIds((prev) => Array.from(new Set([...(prev ?? []), ...h.snapshot_ids])));
          }
        }
      } catch { /* ignore */ }
    }
    void load().finally(() => setEditorReady(true));
  }, []);


  // Serverseitige Live-Suche für Kunden (unabhängig davon, ob alle Kunden schon geladen sind)
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  useEffect(() => {
    const q = customerSearch.trim();
    if (q.length < 2) { setCustomerSearchLoading(false); return; }
    let cancelled = false;
    setCustomerSearchLoading(true);
    const t = setTimeout(async () => {
      const esc = q.replace(/[%,()]/g, ' ');
      const { data } = await supabase
        .from('customers')
        .select('id, company_name, contact_name, email, phone, billing_address, shipping_address, external_customer_id, source_system')
        .or(`company_name.ilike.%${esc}%,contact_name.ilike.%${esc}%,email.ilike.%${esc}%,external_customer_id.ilike.%${esc}%`)
        .limit(50);
      if (cancelled) return;
      if (data?.length) {
        setCustomers((prev) => {
          const map = new Map<string, any>(prev.map((p) => [p.id, p]));
          for (const c of data) map.set(c.id, c);
          return Array.from(map.values());
        });
      }
      setCustomerSearchLoading(false);
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [customerSearch]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.toLowerCase().trim();
    if (!q) return [];
    return customers.filter(c =>
      c.company_name?.toLowerCase().includes(q) ||
      c.contact_name?.toLowerCase().includes(q) ||
      c.email?.toLowerCase().includes(q) ||
      c.external_customer_id?.toLowerCase().includes(q)
    ).slice(0, 50);
  }, [customers, customerSearch]);



  // Serverseitige Live-Suche (unabhängig davon, ob der komplette Katalog schon geladen ist)
  useEffect(() => {
    const q = itemSearch.trim();
    let cancelled = false;
    if (q.length < 2) { setRemoteItems([]); setItemSearching(false); return; }
    setItemSearching(true);
    const t = setTimeout(async () => {
      const esc = q.replace(/[%,()]/g, ' ');
      const { data } = await supabase
        .from('zoho_items')
        .select('id, name, sku, description, rate, tax_percentage, unit, status, image_url')
        .or(`name.ilike.%${esc}%,sku.ilike.%${esc}%,description.ilike.%${esc}%`)
        .order('name')
        .limit(50);
      if (cancelled) return;
      // Aktive zuerst, inaktive trotzdem auswählbar
      const rows = (data ?? []).slice().sort((a: any, b: any) =>
        (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1));
      setRemoteItems(rows);
      setItemSearching(false);
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [itemSearch]);

  // Geräte aus dem Product Hub (Gerätestamm) – Priorisierung in der Suche + Fotos im PDF
  type PhDevice = {
    id: string | null; name: string; model: string; sku: string; url: string | null;
    colors: string[]; powers: string[]; configRequired: boolean;
    netPrice: number | null; promoName: string | null; description: string;
    price: PhCountryPrice | null;
  };
  const [phDevices, setPhDevices] = useState<PhDevice[]>([]);
  const [onlyPhDevices, setOnlyPhDevices] = useState(false);
  // Gerätekonfiguration (Farbe / Lasermodul) beim Hinzufügen einer Geräteposition
  const [configOpen, setConfigOpen] = useState(false);
  const [configTarget, setConfigTarget] = useState<DeviceConfigTarget | null>(null);
  const [pendingItem, setPendingItem] = useState<any | null>(null);
  const [configLineId, setConfigLineId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await (supabase as any)
        .from('ph_products')
        .select('id, name, model, sku, hero_image_url, offer_image_url, status, config_colors, config_powers, config_required, price_countries, price_uvp, short_description, long_description')
        .neq('status', 'archived');
      const deDef = PH_PRICE_COUNTRIES.find(c => c.code === 'de')!;
      setPhDevices((data ?? []).map((p: any) => {
        // Aktueller Preis: Deutschland (Netto) aus dem Product Hub
        const price = readCountryPrice(p.price_countries, deDef);
        const raw = Number(price.uvp ?? p.price_uvp ?? 0);
        const vat = Number(price.vat_rate ?? 19);
        const net = raw > 0 ? (price.input_mode === 'gross' ? raw / (1 + vat / 100) : raw) : 0;
        return {
          id: p.id ?? null,
          name: p.name || '', model: p.model || '', sku: p.sku || '',
          url: p.offer_image_url ?? p.hero_image_url ?? null,

          colors: Array.isArray(p.config_colors) ? p.config_colors : [],
          powers: Array.isArray(p.config_powers) ? p.config_powers : [],
          configRequired: p.config_required !== false,
          netPrice: net > 0 ? Math.round(net * 100) / 100 : null,
          promoName: price.promo_active === true ? (price.promo_name || null) : null,
          description: String(p.short_description || p.long_description || '').trim(),
          price: raw > 0 ? { ...price, uvp: raw } : price,
        };
      }));
    })();
  }, []);

  /** Netto-Preis eines Product-Hub-Geräts für eine bestimmte Lasermodul-Leistung. */
  const phNetPriceForPower = useCallback((dev: PhDevice | null | undefined, power?: string | null): number | null => {
    if (!dev) return null;
    if (!dev.price || !power) return dev.netPrice;
    const gross = uvpForPower(dev.price, power);
    if (!gross) return dev.netPrice;
    const vat = Number(dev.price.vat_rate ?? 19);
    const net = dev.price.input_mode === 'gross' ? gross / (1 + vat / 100) : gross;
    return net > 0 ? Math.round(net * 100) / 100 : dev.netPrice;
  }, []);



  const phImages = useMemo(() => phDevices.filter(p => !!p.url) as Array<{ name: string; model: string; sku: string; url: string }>, [phDevices]);

  const norm = (s?: string | null) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  /** Liefert das passende Product-Hub-Gerät zu einem Katalogartikel (oder null). */
  const matchPhDevice = useCallback((i: any): PhDevice | null => {
    const cands = [i?.name, i?.sku].map(norm).filter(Boolean);
    if (!cands.length) return null;
    for (const p of phDevices) {
      const keys = [norm(p.name), norm(p.model), norm(p.sku)].filter(k => k.length >= 4);
      for (const k of keys) for (const c of cands) if (c === k || c.includes(k)) return p;
    }
    return null;
  }, [phDevices]);

  /** Passt ein Katalogartikel zu einem Product-Hub-Gerät? */
  const isPhDevice = useCallback((i: any): boolean => !!matchPhDevice(i), [matchPhDevice]);


  const resolveLineImage = (l: LineItem): string | null => {
    // Farbfoto nur, wenn es tatsächlich dieses Gerät zeigt (BlueIce-Gehäuse)
    const colorImg = deviceColorPhoto((l as any).device_color, l.name);
    if (colorImg) return colorImg;
    if (l.product_image_url) return l.product_image_url;
    if (l.image_url) return l.image_url;

    const dev = matchPhDevice(l);
    if (dev?.url) return dev.url;
    const cands = [l.name, l.sku].map(norm).filter(Boolean);
    if (!cands.length) return null;
    for (const p of phImages) {
      const keys = [norm(p.name), norm(p.model), norm(p.sku)].filter(Boolean);
      for (const k of keys) {
        for (const c of cands) {
          if (k.length >= 5 && (c === k || c.includes(k))) return p.url;
        }
      }
    }
    return null;
  };

  // Artikel ohne eigenes Bild: passendes Foto aus dem Product Hub übernehmen
  // und dauerhaft beim Artikel hinterlegen (einmalig je Artikel).
  const imageBackfilled = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!phDevices.length) return;
    const pending: Array<{ id: string; url: string }> = [];
    for (const i of [...items, ...remoteItems]) {
      if (!i?.id || i.image_url || imageBackfilled.current.has(i.id)) continue;
      const url = matchPhDevice(i)?.url;
      if (!url) continue;
      imageBackfilled.current.add(i.id);
      pending.push({ id: i.id, url });
    }
    if (!pending.length) return;
    const map = new Map(pending.map(p => [p.id, p.url]));
    const patch = (list: any[]) => list.map(i => (map.has(i.id) ? { ...i, image_url: map.get(i.id) } : i));
    setItems(prev => patch(prev));
    setRemoteItems(prev => patch(prev));
    (async () => {
      for (const p of pending) {
        await (supabase as any).from('zoho_items').update({ image_url: p.url }).eq('id', p.id);
      }
    })().catch(() => {});
  }, [items, remoteItems, phDevices, matchPhDevice]);




  const filteredItems = useMemo(() => {
    const q = itemSearch.toLowerCase().trim();
    let list: any[];
    if (!q) {
      list = items;
    } else {
      const local = items.filter(i =>
        i.name?.toLowerCase().includes(q) ||
        i.sku?.toLowerCase().includes(q) ||
        i.description?.toLowerCase().includes(q)
      );
      const map = new Map<string, any>();
      for (const i of [...local, ...remoteItems]) map.set(i.id, i);
      list = Array.from(map.values());
    }
    // Product-Hub-Geräte zuerst
    const withFlag = list.map(i => ({ ...i, _ph: isPhDevice(i) }));

    // Geräte aus dem Product Hub, zu denen es (noch) keinen Katalogartikel gibt,
    // trotzdem auswählbar machen
    const extras: any[] = [];
    {
      const covered = new Set(withFlag.flatMap(i => [norm(i.name), norm(i.sku)]).filter(Boolean));
      for (const p of phDevices) {
        if (q.length >= 2) {
          const hay = `${p.name} ${p.model} ${p.sku}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        const keys = [norm(p.name), norm(p.model), norm(p.sku)].filter(k => k.length >= 4);
        const already = keys.some(k => Array.from(covered).some(c => c === k || c.includes(k)));
        if (already) continue;
        extras.push({
          id: `ph:${norm(p.name) || norm(p.model) || norm(p.sku)}`,
          name: p.name || p.model,
          sku: p.sku || '',
          description: p.description || '',
          rate: p.netPrice ?? 0,
          tax_percentage: 19,
          unit: 'Stk',
          status: 'active',
          image_url: p.url,
          _ph: true,
          _phId: p.id,
          _phColors: p.colors,
          _phPowers: p.powers,
          _phRequired: p.configRequired,
          _phPrice: p.netPrice,
          _phPromo: p.promoName,

        });
      }
    }

    const all = [...extras, ...withFlag];
    const filtered = onlyPhDevices ? all.filter(i => i._ph) : all;
    filtered.sort((a, b) => {
      if (a._ph !== b._ph) return a._ph ? -1 : 1;
      return String(a.name || '').localeCompare(String(b.name || ''), 'de');
    });
    // Product-Hub-Geräte werden nie abgeschnitten
    const phAll = filtered.filter(i => i._ph);
    const rest = filtered.filter(i => !i._ph);
    return [...phAll, ...rest.slice(0, q ? 100 : 40)];

  }, [items, itemSearch, remoteItems, isPhDevice, onlyPhDevices, phDevices]);




  const baseCustomer = customers.find(c => c.id === customerId);
  const [customerOverride, setCustomerOverride] = useState<Record<string, any>>({});
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [draft, setDraft] = useState<any>({});
  const selectedCustomer = baseCustomer ? { ...baseCustomer, ...customerOverride } : null;

  // Reset override when switching customer
  useEffect(() => {
    setCustomerOverride({});
    setEditingCustomer(false);
  }, [customerId]);

  function startEditCustomer() {
    if (!selectedCustomer) return;
    const ba = selectedCustomer.billing_address || {};
    const sa = selectedCustomer.shipping_address || {};
    setDraft({
      company_name: selectedCustomer.company_name || '',
      contact_name: selectedCustomer.contact_name || '',
      email: selectedCustomer.email || '',
      phone: selectedCustomer.phone || '',
      ba_address: ba.address || '',
      ba_street2: ba.street2 || '',
      ba_zip: ba.zip || '',
      ba_city: ba.city || '',
      ba_country: ba.country || '',
      sa_address: sa.address || '',
      sa_street2: sa.street2 || '',
      sa_zip: sa.zip || '',
      sa_city: sa.city || '',
      sa_country: sa.country || '',
    });
    setEditingCustomer(true);
  }

  function buildOverrideFromDraft() {
    const ba = { ...(baseCustomer?.billing_address || {}), address: draft.ba_address, street2: draft.ba_street2, zip: draft.ba_zip, city: draft.ba_city, country: draft.ba_country };
    const sa = { ...(baseCustomer?.shipping_address || {}), address: draft.sa_address, street2: draft.sa_street2, zip: draft.sa_zip, city: draft.sa_city, country: draft.sa_country };
    return {
      company_name: draft.company_name,
      contact_name: draft.contact_name,
      email: draft.email,
      phone: draft.phone,
      billing_address: ba,
      shipping_address: sa,
    };
  }

  function applyDraftLocal() {
    setCustomerOverride(buildOverrideFromDraft());
    setEditingCustomer(false);
    toast.success('Änderungen für dieses Angebot übernommen.');
  }

  async function saveDraftToCustomer() {
    if (!baseCustomer) return;
    setSavingCustomer(true);
    const payload = buildOverrideFromDraft();
    const { error } = await supabase.from('customers').update(payload).eq('id', baseCustomer.id);
    setSavingCustomer(false);
    if (error) {
      toast.error('Speichern fehlgeschlagen: ' + error.message);
      return;
    }
    setCustomers(prev => prev.map(c => c.id === baseCustomer.id ? { ...c, ...payload } : c));
    setCustomerOverride({});
    setEditingCustomer(false);
    toast.success('Kundendaten in Stammdaten gespeichert.');
  }

  async function openLeadsPanel() {
    setLeadsOpen(v => !v);
    if (leads.length === 0 && !leadsLoading) {
      setLeadsLoading(true);
      const { data, error } = await supabase
        .from('sales_leads')
        .select('id, created_at, first_name, last_name, company, email, phone, country_code, requested_products, interests, additional_interests, delivery_preference, consultation_type, notes, message, lead_score, score_category, converted_customer_id')
        .eq('archived', false)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) toast.error('Anfragen konnten nicht geladen werden.');
      setLeads(data ?? []);
      setLeadsLoading(false);
    }
  }

  const filteredLeads = useMemo(() => {
    const q = leadSearch.toLowerCase().trim();
    if (!q) return leads.slice(0, 80);
    return leads.filter(l =>
      (l.first_name || '').toLowerCase().includes(q) ||
      (l.last_name || '').toLowerCase().includes(q) ||
      (l.company || '').toLowerCase().includes(q) ||
      (l.email || '').toLowerCase().includes(q) ||
      (l.phone || '').toLowerCase().includes(q)
    ).slice(0, 80);
  }, [leads, leadSearch]);

  function applyLead(l: any) {
    // 1) Kunde verbinden
    let matched: any = null;
    if (l.converted_customer_id) {
      matched = customers.find(c => c.id === l.converted_customer_id) || null;
    }
    if (!matched && l.email) {
      matched = customers.find(c => (c.email || '').toLowerCase() === String(l.email).toLowerCase()) || null;
    }
    if (!matched && l.company) {
      matched = customers.find(c => (c.company_name || '').toLowerCase() === String(l.company).toLowerCase()) || null;
    }
    if (matched) {
      setCustomerId(matched.id);
      setCustomerSearch('');
      toast.success(`Kunde übernommen: ${matched.company_name || matched.contact_name}`);
    } else {
      setCustomerId('');
      setCustomerSearch(l.company || `${l.first_name ?? ''} ${l.last_name ?? ''}`.trim() || l.email || '');
      toast.info('Kein passender Kunde gefunden – bitte unten aus der Liste auswählen oder anlegen.');
    }

    // 2) Notizen aus Anfrage zusammenstellen
    const noteParts: string[] = [];
    const fullName = `${l.first_name ?? ''} ${l.last_name ?? ''}`.trim();
    if (fullName) noteParts.push(`Anfrage von: ${fullName}${l.company ? ` (${l.company})` : ''}`);
    if (l.email) noteParts.push(`E-Mail: ${l.email}`);
    if (l.phone) noteParts.push(`Telefon: ${[l.country_code, l.phone].filter(Boolean).join(' ')}`);
    if (l.consultation_type) noteParts.push(`Beratungsart: ${l.consultation_type}`);
    if (l.delivery_preference) noteParts.push(`Lieferzeitraum: ${l.delivery_preference}`);
    if (Array.isArray(l.interests) && l.interests.length) noteParts.push(`Interessen: ${l.interests.join(', ')}`);
    if (Array.isArray(l.additional_interests) && l.additional_interests.length) noteParts.push(`Zusätzlich: ${l.additional_interests.join(', ')}`);
    if (l.requested_products) noteParts.push(`Gewünschte Produkte: ${l.requested_products}`);
    if (l.message) noteParts.push(`Nachricht: ${l.message}`);
    if (l.notes) noteParts.push(`Notizen: ${l.notes}`);
    setNotes(prev => (prev ? prev + '\n\n' : '') + noteParts.join('\n'));

    setLeadsOpen(false);
  }


  const buildLineFromItem = (it: any, cfg?: DeviceConfig | null): LineItem => {
    const dev = matchPhDevice(it) || (it._phId ? phDevices.find(p => p.id === it._phId) || null : null);
    // Bild-Snapshot: bevorzugt das im Product Hub festgelegte Angebotsbild
    const img = it.image_url || it.hero_image_url || dev?.url || undefined;
    // Aktueller Preis aus dem Product Hub hat Vorrang – inkl. Staffelung nach Lasermodul-Leistung
    const tiered = phNetPriceForPower(dev, cfg?.laser_module_power);
    const hubPrice = Number(tiered ?? it._phPrice ?? dev?.netPrice ?? 0);


    return {
      id: crypto.randomUUID(),
      item_id: it.id,
      name: it.name || '',
      description: it.description || dev?.description || '',
      sku: it.sku || '',
      quantity: 1,
      rate: hubPrice > 0 ? hubPrice : Number(it.rate || 0),
      tax_percentage: Number(it.tax_percentage || 19),
      image_url: img,
      ph_product_id: cfg?.product_id ?? dev?.id ?? null,
      ph_product_name: cfg?.product_name ?? (dev ? (it.name || dev.name) : null),
      product_image_url: img ?? null,
      device_color: cfg?.device_color ?? null,
      ral_color_code: cfg?.ral_color_code ?? null,
      laser_module_power: cfg?.laser_module_power ?? null,
      config_colors: it._phColors ?? dev?.colors ?? undefined,
      config_powers: it._phPowers ?? dev?.powers ?? undefined,
    };
  };

  const appendLine = (line: LineItem) => {
    setLines(prev => [...prev.filter(l => l.name || l.sku || l.rate), line]);
  };

  const addItem = (it: any) => {
    const dev: any = it._ph
      ? (it._phId !== undefined
        ? { id: it._phId, name: it.name, colors: it._phColors, powers: it._phPowers, configRequired: it._phRequired !== false, url: it.image_url ?? null }
        : matchPhDevice(it))
      : matchPhDevice(it);
    if (dev && dev.configRequired !== false) {
      const img = it.image_url || dev.url || null;
      if (!img) {
        toast.warning('Für dieses Gerät ist im Product Hub noch kein Angebotsbild hinterlegt.');
      }
      // Gerät: erst konfigurieren, dann in das Angebot übernehmen
      setConfigTarget({
        productId: dev.id ?? null,
        productName: it.name || dev.name,
        colors: dev.colors,
        powers: dev.powers,
        imageUrl: img,
      });
      setPendingItem(it);
      setConfigLineId(null);
      setConfigOpen(true);
      setItemSearch('');
      return;
    }
    appendLine(buildLineFromItem(it));
    setItemSearch('');
  };



  const applyDeviceConfig = (cfg: DeviceConfig) => {
    if (configLineId) {
      setLines(prev => prev.map(l => {
        if (l.id !== configLineId) return l;
        const pid = cfg.product_id ?? l.ph_product_id ?? null;
        const dev = (pid ? phDevices.find(p => p.id === pid) : null) || matchPhDevice(l);
        const tiered = phNetPriceForPower(dev, cfg.laser_module_power);
        return {
          ...l,
          ph_product_id: pid,
          ph_product_name: cfg.product_name ?? l.ph_product_name ?? null,
          device_color: cfg.device_color ?? null,
          ral_color_code: cfg.ral_color_code ?? null,
          laser_module_power: cfg.laser_module_power ?? null,
          rate: tiered && tiered > 0 ? tiered : l.rate,
        };
      }));
    } else if (pendingItem) {
      appendLine(buildLineFromItem(pendingItem, cfg));
    }

    setPendingItem(null);
    setConfigLineId(null);
  };

  const openLineConfig = (l: LineItem) => {
    const dev = matchPhDevice(l);
    setConfigTarget({
      productId: l.ph_product_id ?? dev?.id ?? null,
      productName: l.name,
      colors: l.config_colors ?? dev?.colors ?? null,
      powers: l.config_powers ?? dev?.powers ?? null,
      imageUrl: l.product_image_url ?? l.image_url ?? dev?.url ?? null,

      initial: {
        device_color: l.device_color,
        ral_color_code: l.ral_color_code,
        laser_module_power: l.laser_module_power,
        product_id: l.ph_product_id ?? dev?.id ?? null,
        product_name: l.ph_product_name ?? l.name,
      },
    });
    setPendingItem(null);
    setConfigLineId(l.id);
    setConfigOpen(true);
  };

  const updateLine = (id: string, patch: Partial<LineItem>) => {

    setLines(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));
  };

  const removeLine = (id: string) => {
    setLines(prev => (prev.length === 1 ? [newLine()] : prev.filter(l => l.id !== id)));
  };

  const reorderLine = (id: string, direction: -1 | 1) => {
    if (isLockedForEdit) return;
    setLines(prev => moveLine(prev, id, direction));
  };

  // Preisbasis wählbar: Einzelpreise sind entweder Brutto (inkl. MwSt) oder Netto.
  const lineCalc = (l: LineItem) => {
    const qty = Number(l.quantity) || 0;
    // Positionsrabatt wird vom Einzelpreis abgezogen, bevor Netto/Brutto berechnet wird.
    const rate = calcLineDiscount(l).unitPrice;
    const tax = Number(l.tax_percentage) || 0;
    if (tax > 0) {
      if (priceMode === 'net') {
        const net = qty * rate;
        const gross = net * (1 + tax / 100);
        return { net, tax: gross - net, gross };
      }
      const gross = qty * rate;
      const net = gross / (1 + tax / 100);
      return { net, tax: gross - net, gross };
    }
    const net = qty * rate;
    return { net, tax: 0, gross: net };
  };

  const totals = useMemo(() => {
    let net = 0, tax = 0, gross = 0;
    for (const l of lines) {
      const c = lineCalc(l);
      net += c.net; tax += c.tax; gross += c.gross;
    }
    return { net, tax, gross };
  }, [lines, priceMode]);

  const fmtMoney = (n: number) => n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  const financePreview = offerFinancePreview(payPrice === '' ? totals.gross : Number(payPrice), activeDiscount, Number(payDown || 0), payTerm);
  const demoOrder = useMemo(() => financePreview ? {
    order_number: offerNumber,
    customers: selectedCustomer,
    billing_address: selectedCustomer?.billing_address,
    shipping_address: selectedCustomer?.shipping_address,
    total_amount: financePreview.total,
    deposit_amount: financePreview.downPayment,
    preview_term: financePreview.term,
    items: lines.map(line => ({ item_name: line.name, sku: line.sku, quantity: line.quantity, rate: line.rate, discount: calcLineDiscount(line).discountTotal || null })),
  } : null, [offerNumber, selectedCustomer, lines, financePreview?.total, financePreview?.downPayment, financePreview?.term]);

  const loadTemplateDataUrl = async (): Promise<string> => {
    if ((loadTemplateDataUrl as any)._cache) return (loadTemplateDataUrl as any)._cache;
    const res = await fetch(templateAsset.url);
    const blob = await res.blob();
    const dataUrl: string = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
    (loadTemplateDataUrl as any)._cache = dataUrl;
    return dataUrl;
  };

  // Säubert Item-Beschreibungen für jsPDF/Helvetica (WinAnsi):
  // - entfernt Zero-Width-Chars
  // - ersetzt diverse Bullet/Wingdings/Symbol-Zeichen durch "•"
  // - normalisiert Tabs/Whitespace und Zeilenumbrüche
  const sanitizeDescription = (raw: string): string => {
    let s = raw
      // Zero-width / BOM / RTL marks
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
      // Häufige Wingdings/Symbol-Bullets → •
      .replace(/[\uF0A7\uF0B7\uF0A8\uF0FC\uF0E0\uF076\uF06C\uF0D8]/g, '•')
      // Sonstige Bullet-Glyphen → •
      .replace(/[●◦▪■□◆▶➤✓✔☑»]/g, '•')
      // Soft hyphen entfernen
      .replace(/\u00AD/g, '')
      // Geschützte Leerzeichen normalisieren
      .replace(/[\u00A0\u202F\u2007]/g, ' ')
      // Tabs → 2 Spaces
      .replace(/\t/g, '  ')
      // Windows-Zeilenenden vereinheitlichen
      .replace(/\r\n?/g, '\n');
    // Bullets sauber am Zeilenanfang: "• Text"
    s = s.replace(/^[ \t]*•[ \t]*/gm, '• ');
    // Mehrfache Leerzeichen reduzieren (nicht über Zeilen hinweg)
    s = s.replace(/[ ]{2,}/g, ' ');
    // Mehrfache Leerzeilen begrenzen
    s = s.replace(/\n{3,}/g, '\n\n');
    return s.trim();
  };

  const buildPDF = async (): Promise<jsPDF | null> => {
    if (!selectedCustomer) {
      toast.error('Bitte zuerst einen Kunden auswählen.');
      return null;
    }
    const validLines = lines.filter(l => l.name && l.quantity > 0);
    if (validLines.length === 0) {
      toast.error('Bitte mindestens eine Position erfassen.');
      return null;
    }

    // Geräte aus dem Product Hub: ohne Bild und ohne vollständige Konfiguration kein Kundenangebot
    const deviceLines = validLines.filter(l => l.ph_product_id || matchPhDevice(l));
    const missingImage = deviceLines.filter(l => !(l.product_image_url || l.image_url || matchPhDevice(l)?.url));
    if (missingImage.length) {
      toast.error(`Kein Angebotsbild hinterlegt für: ${missingImage.map(l => l.name).join(', ')}`);
      return null;
    }
    const missingCfg = deviceLines.filter(l => !deviceConfigComplete(l));
    if (missingCfg.length) {
      toast.error(`Gerätekonfiguration fehlt für: ${missingCfg.map(l => l.name).join(', ')}`);
      return null;
    }



    const doc = createPDF({ unit: 'mm', format: 'a4' });
    const PAGE_W = 210;
    const PAGE_H = 297;
    const LEFT = 30; // right of the blue stripe
    const RIGHT = 195;
    const CONTENT_W = RIGHT - LEFT;
    const TOP_CONTENT = 55; // below logo
    const BOTTOM_LIMIT = 265; // above footer

    const templateUrl = await loadTemplateDataUrl();
    const drawTemplate = () => {
      doc.addImage(templateUrl, 'JPEG', 0, 0, PAGE_W, PAGE_H, undefined, 'FAST');
    };
    drawTemplate();

    // Logo top-right (400×180 px @ 96dpi → ~105.83 × 47.63 mm)
    try {
      const logoRes = await fetch(alixLogoAsset.url);
      const logoBlob = await logoRes.blob();
      const logoDataUrl: string = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = reject;
        r.readAsDataURL(logoBlob);
      });
      const PX_TO_MM = 25.4 / 96;
      const LOGO_W = 400 * 0.75 * PX_TO_MM; // 25% kleiner
      const LOGO_H = LOGO_W * (347 / 1920); // proportional zum Original 1920×347
      const LOGO_X = RIGHT - LOGO_W;
      const LOGO_Y = 10;
      doc.addImage(logoDataUrl, 'PNG', LOGO_X, LOGO_Y, LOGO_W, LOGO_H, undefined, 'FAST');
    } catch (err) {
      console.error('[Angebot PDF] Logo konnte nicht geladen werden:', err);
      toast.error('Logo konnte nicht geladen werden', { description: String((err as any)?.message || err) });
    }

    // Title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(20, 60, 110);
    doc.text('Angebot', LEFT, TOP_CONTENT);

    // Meta block (right side)
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(60, 60, 60);
    const metaX = 130;
    let my = TOP_CONTENT - 4;
    doc.text(`Angebotsnummer:`, metaX, my); doc.text(offerNumber, RIGHT, my, { align: 'right' }); my += 5;
    doc.text(`Datum:`, metaX, my); doc.text(new Date(offerDate).toLocaleDateString('de-DE'), RIGHT, my, { align: 'right' }); my += 5;
    if (validUntil) { doc.text(`Gültig bis:`, metaX, my); doc.text(new Date(validUntil).toLocaleDateString('de-DE'), RIGHT, my, { align: 'right' }); my += 5; }
    if (salesAdvisor) { doc.text(`Verkaufsberater:`, metaX, my); doc.text(salesAdvisor, RIGHT, my, { align: 'right' }); my += 5; }
    if (deliveryWeek) {
      const wkMatch = deliveryWeek.match(/^(\d{4})-W(\d{2})$/);
      const wkLabel = wkMatch ? `KW ${wkMatch[2]} / ${wkMatch[1]}` : deliveryWeek;
      doc.text(`Voraussichtl.`, metaX, my); my += 4.2;
      doc.text(`Liefertermin:`, metaX, my); doc.text(wkLabel, RIGHT, my, { align: 'right' }); my += 5;
    }

    // Customer block
    doc.setTextColor(120, 120, 120);
    doc.setFontSize(8);
    doc.text('Alix Lasers GmbH · Zeppelin Straße 3 · 12529 Berlin- Schönefeld', LEFT, TOP_CONTENT + 14);
    doc.setDrawColor(200, 200, 200);
    doc.line(LEFT, TOP_CONTENT + 16, LEFT + 80, TOP_CONTENT + 16);

    doc.setTextColor(30, 30, 30);
    doc.setFontSize(10);
    let cy = TOP_CONTENT + 22;
    doc.setFont('helvetica', 'bold');
    doc.text(selectedCustomer.company_name || selectedCustomer.contact_name || '—', LEFT, cy); cy += 5;
    doc.setFont('helvetica', 'normal');
    if (selectedCustomer.contact_name && selectedCustomer.company_name) {
      doc.text(`z.Hd. ${selectedCustomer.contact_name}`, LEFT, cy); cy += 5;
    }
    const ba: any = selectedCustomer.billing_address || {};
    if (ba.address) { doc.text(String(ba.address), LEFT, cy); cy += 5; }
    if (ba.street2) { doc.text(String(ba.street2), LEFT, cy); cy += 5; }
    const zipCity = [ba.zip, ba.city].filter(Boolean).join(' ');
    if (zipCity) { doc.text(zipCity, LEFT, cy); cy += 5; }
    if (ba.country) { doc.text(String(ba.country), LEFT, cy); cy += 5; }

    // Greeting
    cy += 6;
    doc.setFontSize(10);
    doc.text(
      `Sehr geehrte${selectedCustomer.contact_name ? `/r ${selectedCustomer.contact_name}` : ' Damen und Herren'},`,
      LEFT, cy,
    );
    cy += 6;
    doc.text(
      doc.splitTextToSize(
        `vielen Dank für Ihre Anfrage. Gerne unterbreiten wir Ihnen folgendes Angebot:`,
        CONTENT_W,
      ),
      LEFT, cy,
    );
    cy += 8;

    if (specialOffer.trim()) {
      const lines = doc.splitTextToSize(specialOffer.trim(), CONTENT_W - 6);
      const boxH = lines.length * 5 + 8;
      doc.setFillColor(255, 247, 220);
      doc.setDrawColor(212, 175, 55);
      doc.roundedRect(LEFT, cy, CONTENT_W, boxH, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(140, 90, 0);
      doc.text('Zusätzliche Vereinbarungen', LEFT + 3, cy + 5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(60, 40, 0);
      doc.text(lines, LEFT + 3, cy + 10);
      doc.setTextColor(30, 30, 30);
      cy += boxH + 6;
    }


    // Produktfotos je Position laden (Artikelliste / Gerätestamm)
    const toDataUrl = async (url: string): Promise<string | null> => {
      try {
        const r = await fetch(url);
        const b = await r.blob();
        return await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result as string);
          fr.onerror = rej;
          fr.readAsDataURL(b);
        });
      } catch { return null; }
    };
    const rowImages: Array<string | null> = [];
    for (const l of validLines) {
      const u = resolveLineImage(l);
      rowImages.push(u ? await toDataUrl(u) : null);
    }
    const hasImages = rowImages.some(Boolean);
    const hasDiscount = hasAnyLineDiscount(validLines);
    // Mit Rabattspalte wird die Fotospalte schmaler, damit der Artikeltext lesbar bleibt.
    const IMG_COL_W = hasDiscount ? 26 : 34;
    const IMG_SIZE = hasDiscount ? 22 : 30;


    autoTable(doc, {
      startY: cy,
      margin: { left: LEFT, right: PAGE_W - RIGHT, top: TOP_CONTENT, bottom: PAGE_H - BOTTOM_LIMIT },
      head: [[
        'Pos', ...(hasImages ? ['Foto'] : []), 'Artikel', 'Menge', 'Einzelpreis', ...(hasDiscount ? ['Rabatt'] : []), 'Summe',
      ]],
      body: validLines.map((l, idx) => {
        const d = calcLineDiscount(l);
        return [
          idx + 1,
          ...(hasImages ? [''] : []),
          `${l.name}${l.sku ? ` (${l.sku})` : ''}${l.description ? `\n${sanitizeDescription(l.description)}` : ''}${deviceConfigLines(l).length ? `\n${deviceConfigLines(l).join('\n')}` : ''}`,
          l.quantity,
          fmtMoney(l.rate),
          ...(hasDiscount ? [d.hasDiscount ? `${lineDiscountLabel(l, fmtMoney)}\n= ${fmtMoney(d.unitPrice)}` : '—'] : []),
          fmtMoney(d.lineTotal),
        ];
      }),
      styles: { font: 'Inter', fontStyle: 'normal', fontSize: 9, cellPadding: 2 },
      headStyles: { font: 'Inter', fontStyle: 'bold', fillColor: [183, 217, 255], textColor: [20, 60, 110] },
      bodyStyles: { font: 'Inter', fontStyle: 'normal' },
      alternateRowStyles: { fillColor: [245, 249, 255] },
      columnStyles: (() => {
        const off = hasImages ? 1 : 0;
        const cols: Record<number, any> = { 0: { cellWidth: 10, halign: 'center' } };
        if (hasImages) cols[1] = { cellWidth: IMG_COL_W, minCellHeight: IMG_SIZE + 3 };
        cols[2 + off] = { halign: 'right', cellWidth: hasDiscount ? 14 : 18 };
        cols[3 + off] = { halign: 'right', cellWidth: hasDiscount ? 24 : (hasImages ? 26 : 28) };
        if (hasDiscount) cols[4 + off] = { halign: 'right', cellWidth: 24 };
        cols[(hasDiscount ? 5 : 4) + off] = { halign: 'right', cellWidth: hasDiscount ? 24 : (hasImages ? 26 : 28) };
        return cols;
      })(),
      rowPageBreak: 'auto',
      didDrawCell: (data: any) => {
        if (!hasImages) return;
        if (data.section !== 'body' || data.column.index !== 1) return;
        const img = rowImages[data.row.index];
        if (!img) return;
        try {
          const fmt = img.startsWith('data:image/png') ? 'PNG' : 'JPEG';
          // proportional einpassen – nie verzerrt, nie abgeschnitten
          let w = IMG_SIZE, h = IMG_SIZE;
          try {
            const props: any = (doc as any).getImageProperties(img);
            const ratio = (props?.width || 1) / (props?.height || 1);
            if (ratio >= 1) { w = IMG_SIZE; h = IMG_SIZE / ratio; }
            else { h = IMG_SIZE; w = IMG_SIZE * ratio; }
          } catch { /* Standardmaße verwenden */ }
          const x = data.cell.x + (IMG_COL_W - w) / 2;
          const y = data.cell.y + Math.max(1.5, (data.cell.height - h) / 2);
          doc.addImage(img, fmt, x, y, w, h, undefined, 'FAST');
        } catch { /* ignore */ }

      },
      willDrawPage: () => {
        // Draw template as background BEFORE row content on each new page
        const pageNo = (doc as any).internal.getCurrentPageInfo().pageNumber;
        if (pageNo > 1) drawTemplate();
      },

    });


    let finalY = (doc as any).lastAutoTable.finalY + 8;
    if (finalY > BOTTOM_LIMIT - 40) {
      doc.addPage();
      drawTemplate();
      finalY = TOP_CONTENT;
    }

    // Totals box (ohne MwSt-Ausweis)
    const totalsX = 130;
    doc.setDrawColor(20, 60, 110);
    doc.line(totalsX, finalY + 8, RIGHT, finalY + 8);
    doc.setFontSize(12);
    doc.setTextColor(20, 60, 110);
    if (activeDiscount > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text('Zwischensumme:', totalsX, finalY + 13);
      doc.text(fmtMoney(totals.gross), RIGHT, finalY + 13, { align: 'right' });
      doc.text('Rabatt:', totalsX, finalY + 18);
      doc.text(`-${fmtMoney(activeDiscount)}`, RIGHT, finalY + 18, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text('Gesamt:', totalsX, finalY + 25);
      doc.text(fmtMoney(Math.max(0, totals.gross - activeDiscount)), RIGHT, finalY + 25, { align: 'right' });
      if (priceMode === 'gross') {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text('inkl. gesetzlicher MwSt.', RIGHT, finalY + 30, { align: 'right' });
        doc.setFontSize(12);
      }
      finalY += 11;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.text('Gesamt:', totalsX, finalY + 14);
      doc.text(fmtMoney(totals.gross), RIGHT, finalY + 14, { align: 'right' });
      if (priceMode === 'gross') {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text('inkl. gesetzlicher MwSt.', RIGHT, finalY + 19, { align: 'right' });
        doc.setFontSize(12);
      }
    }


    // Payment block
    let py = finalY + 24;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(20, 60, 110);
    doc.text(`Zahlung: ${payType}`, LEFT, py);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);
    py += 5;
    if (payType === 'Direktkauf') {
      const rabatt = activeDiscount;
      const amount = Math.max(0, (parseFloat(payPrice) || 0) - (parseFloat(payDown) || 0) - rabatt);
      if (parseFloat(payDown) > 0) {
        doc.text(`Anzahlung: ${fmtMoney(parseFloat(payDown))}`, LEFT, py); py += 5;
      }
      if (rabatt > 0) {
        doc.text(`Rabatt: -${fmtMoney(rabatt)}`, LEFT, py); py += 5;
      }
      doc.text(`Einmalzahlung: ${fmtMoney(amount > 0 ? amount : totals.gross)}`, LEFT, py); py += 5;
    } else if (payType === 'Miete') {

      const kaution = parseFloat(payDown) || 0;
      const monatlich = parseFloat(payRate) || 0;
      const restwert = Math.max(0, (parseFloat(payPrice) || 0) - kaution - monatlich * payTerm);
      if (kaution > 0) { doc.text(`Kaution: ${fmtMoney(kaution)}`, LEFT, py); py += 5; }
      doc.text(`Laufzeit: ${payTerm} Monate`, LEFT, py); py += 5;
      doc.text(`Monatliche Miete: ${fmtMoney(monatlich)}`, LEFT, py); py += 5;
      doc.text(`Restwert der Maschine: ${fmtMoney(restwert)}`, LEFT, py); py += 5;
    } else {
      const base = Math.max(0, (parseFloat(payPrice) || 0) - (parseFloat(payDown) || 0) - activeDiscount);
      const rate = payTerm > 0 ? base / payTerm : 0;
      if (parseFloat(payDown) > 0) { doc.text(`Anzahlung: ${fmtMoney(parseFloat(payDown))}`, LEFT, py); py += 5; }
      if (activeDiscount > 0) { doc.text(`Rabatt: -${fmtMoney(activeDiscount)}`, LEFT, py); py += 5; }
      doc.text(`Basis: ${fmtMoney(base)}`, LEFT, py); py += 5;
      doc.text(`Laufzeit: ${payTerm} Monate`, LEFT, py); py += 5;
      doc.text(`Monatliche Rate: ${fmtMoney(rate)}`, LEFT, py); py += 5;
    }

    if (notes) {
      py += 4;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(20, 60, 110);
      doc.text('Anmerkungen / Bedingungen', LEFT, py); py += 5;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(60, 60, 60);
      const wrapped = doc.splitTextToSize(notes, CONTENT_W);
      doc.text(wrapped, LEFT, py);
    }

    // Katalog-Snapshot Anhang: Bild + Langbeschreibung pro Position mit snapshot_id
    const snapshotLines = validLines.filter(l => (l as any).snapshot_id);
    if (snapshotLines.length > 0) {
      const urlToDataUrl = async (url: string): Promise<string | null> => {
        try {
          const r = await fetch(url);
          const b = await r.blob();
          return await new Promise((res, rej) => {
            const fr = new FileReader();
            fr.onload = () => res(fr.result as string);
            fr.onerror = rej;
            fr.readAsDataURL(b);
          });
        } catch { return null; }
      };

      doc.addPage();
      drawTemplate();
      let ay = TOP_CONTENT;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(20, 60, 110);
      doc.text('Artikel-Details (Katalog-Snapshot)', LEFT, ay);
      ay += 8;

      for (const l of snapshotLines as any[]) {
        const img = l.image_url ? await urlToDataUrl(l.image_url) : null;
        const longText = sanitizeDescription(l.long_text || l.description || '');
        const blockTop = ay;
        const IMG_W = 40;
        const IMG_H = 28;
        const textX = img ? LEFT + IMG_W + 4 : LEFT;
        const textW = img ? CONTENT_W - IMG_W - 4 : CONTENT_W;

        // Header (name + sku + price)
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(20, 60, 110);
        doc.text(`${l.name}${l.sku ? ` (${l.sku})` : ''}`, textX, ay + 4);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(90, 90, 90);
        doc.text(
          (() => {
            const d = calcLineDiscount(l);
            return d.hasDiscount
              ? `${fmtMoney(d.unitPrice)} (statt ${fmtMoney(l.rate)}, Rabatt ${lineDiscountLabel(l, fmtMoney)}) · Menge ${l.quantity}`
              : `${fmtMoney(l.rate)} · Menge ${l.quantity}`;
          })(),
          textX, ay + 9,
        );

        // Body
        doc.setFontSize(9);
        doc.setTextColor(50, 50, 50);
        const wrapped = doc.splitTextToSize(longText || '—', textW);
        doc.text(wrapped, textX, ay + 15);
        const textH = 15 + wrapped.length * 4.2;

        if (img) {
          try {
            const fmt = img.startsWith('data:image/png') ? 'PNG' : 'JPEG';
            doc.addImage(img, fmt, LEFT, ay, IMG_W, IMG_H, undefined, 'FAST');
          } catch { /* ignore */ }
        }

        const blockH = Math.max(IMG_H, textH) + 6;
        ay = blockTop + blockH;

        // Trennlinie
        doc.setDrawColor(220, 220, 220);
        doc.line(LEFT, ay - 2, RIGHT, ay - 2);

        if (ay > BOTTOM_LIMIT - 30) {
          doc.addPage();
          drawTemplate();
          ay = TOP_CONTENT;
        }
      }
    }


    // Optional appendix (marketing + Bonitäts-Hinweis)
    if (includeAppendix) {
      doc.addPage();
      drawTemplate();
      let ay = TOP_CONTENT;

      const intro = 'Alix Smart KI ist kein einfacher Laser – sondern ein komplettes Erfolgspaket für moderne Studios und Kliniken. Mit Alix Lasers erhalten Sie nicht nur leistungsstarke KI-gestützte Technologie, sondern ein durchdachtes Gesamtkonzept aus Service, Sicherheit, Schulung, Marketing und persönlicher Betreuung.';
      const bullets = [
        'Europas KI Leader',
        'Über 15 Jahre Erfahrung',
        '10 Jahre Geräte-Garantie vor Ort',
        'Ersatzgerät innerhalb von 24 Stunden bei Ausfall',
        'Long Life Laserschüsse Garantie',
        'Kein Aufladen oder Einsenden',
        '24/7 Betreuung durch unsere Hotline',
        'Flexible Finanzierungsmöglichkeiten',
        'Alix Mietkauf mit 0 % Zinsen',
        'Schulungswochenende in Berlin',
        'Zugang zur Alix Akademie',
        'Original Alix Lasers Systeme und Zubehör',
        'Umfangreiches Media- und Marketingpaket',
        'Online-Reservierungstool',
        'Digitaler Online-Anamnesebogen',
        'Eigene Webseiten- und Marketinglösungen',
        '5.000 Flyer inklusive',
        'Professionelle Social-Media-Vorlagen',
        'Persönliche Betreuung',
      ];
      const outro = 'Unsere Lasersysteme werden je nach Leistungsgruppe, Ausstattung und individuellen Anforderungen konfiguriert und kalkuliert. Die ausgezeichnete Laser-Serie BlueIce Smart KI bietet den intelligenten Einstieg in die moderne KI-gestützte Lasertechnologie von Alix Lasers und vereint Leistung, Wirtschaftlichkeit und Zukunftssicherheit auf höchstem Niveau.';
      const legal = 'Mit Abgabe einer Bestellung, Anfrage oder eines Finanzierungswunsches erklärt sich der Kunde ausdrücklich damit einverstanden, dass Alix Lasers GmbH sowie gegebenenfalls beauftragte Finanzierungspartner, Leasinggesellschaften, Kreditversicherer oder Auskunfteien eine Bonitäts- und Identitätsprüfung durchführen dürfen. Hierzu dürfen die zur Vertragsprüfung erforderlichen Daten verarbeitet, übermittelt und abgefragt werden. Die Annahme eines Auftrags sowie die Gewährung von Finanzierungs-, Mietkauf- oder Leasingangeboten erfolgen vorbehaltlich einer erfolgreichen Bonitätsprüfung.';

      const ensureSpace = (needed: number) => {
        if (ay + needed > BOTTOM_LIMIT) {
          doc.addPage();
          drawTemplate();
          ay = TOP_CONTENT;
        }
      };

      const writeBlock = (text: string, size = 9.5, lineH = 4.6, color: [number, number, number] = [60, 60, 60]) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(size);
        doc.setTextColor(...color);
        const lines = doc.splitTextToSize(text, CONTENT_W);
        for (const ln of lines) {
          ensureSpace(lineH);
          doc.text(ln, LEFT, ay);
          ay += lineH;
        }
      };

      // Heading
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(20, 60, 110);
      ensureSpace(8);
      doc.text('Ihr Alix Smart KI Erfolgspaket', LEFT, ay);
      ay += 8;

      writeBlock(intro);
      ay += 3;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(20, 60, 110);
      ensureSpace(6);
      doc.text('Warum sich Studios und Kliniken für Alix Lasers entscheiden:', LEFT, ay);
      ay += 6;

      // Bullets in two columns
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(60, 60, 60);
      const colW = CONTENT_W / 2 - 3;
      const bulletH = 5;
      const half = Math.ceil(bullets.length / 2);
      const left = bullets.slice(0, half);
      const right = bullets.slice(half);
      const rows = Math.max(left.length, right.length);
      ensureSpace(rows * bulletH + 2);
      const startY = ay;
      for (let r = 0; r < left.length; r++) {
        doc.text(`•  ${left[r]}`, LEFT, startY + r * bulletH);
      }
      for (let r = 0; r < right.length; r++) {
        doc.text(`•  ${right[r]}`, LEFT + colW + 6, startY + r * bulletH);
      }
      ay = startY + rows * bulletH + 4;

      writeBlock(outro);
      ay += 3;

      // Legal note
      doc.setDrawColor(200, 200, 200);
      ensureSpace(6);
      doc.line(LEFT, ay, RIGHT, ay);
      ay += 4;
      writeBlock(legal, 8.5, 4.2, [90, 90, 90]);
      ay += 6;

      // Sign-off
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(20, 60, 110);
      ensureSpace(10);
      doc.text('Mit freundlichen Grüßen', LEFT, ay); ay += 5;
      doc.setFont('helvetica', 'bold');
      doc.text('Alix Lasers Deutschland', LEFT, ay);
    }


    // Page numbers + offer number on every page (header on page 2+)
    const totalPages = (doc as any).internal.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      if (i > 1) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(60, 60, 60);
        doc.text(`Angebot ${offerNumber}`, LEFT, TOP_CONTENT - 8);
        doc.setDrawColor(200, 200, 200);
        doc.line(LEFT, TOP_CONTENT - 5, RIGHT, TOP_CONTENT - 5);
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(120, 120, 120);
      doc.text(`Angebot ${offerNumber}  ·  Seite ${i} von ${totalPages}`, RIGHT, PAGE_H - 4, { align: 'right' });
    }

    return doc;
  };

  const generatePDF = async () => {
    // Angebot zuerst speichern, damit es in der Angebotsliste erscheint
    // und die Angebotsnummer final vergeben ist, bevor das PDF heruntergeladen wird.
    const saved = await saveOffer(true);
    if (!saved) {
      toast.error('Angebot konnte nicht gespeichert werden – PDF wurde nicht erstellt.');
      return;
    }
    const doc = await buildPDF();
    if (!doc) return;
    await downloadStampedPdf(doc, 'offer', `${offerNumber}.pdf`, offerNumber, { customer_id: customerId || null, title: `Angebot ${offerNumber}` });
    toast.success('Angebot gespeichert und als PDF erstellt.');
  };


  // ---------- Live-Vorschau ----------
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(true);

  const refreshPreview = async () => {
    if (!selectedCustomer) return;
    if (!lines.some((l) => l.name && l.quantity > 0)) return;
    setPreviewLoading(true);
    try {
      const doc = await buildPDF();
      if (!doc) return;
      // Data-URI statt blob: – funktioniert auch in sandboxed iframes (Lovable-Preview)
      const url = doc.output('datauristring') as string;
      setPreviewUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (e) {
      console.error('PDF preview failed', e);
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (loading) return;
    if (!previewOpen) return;
    const t = setTimeout(() => { refreshPreview(); }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    loading, previewOpen, selectedCustomer?.id, offerNumber, offerDate, validUntil,
    salesAdvisor, deliveryWeek, specialOffer, notes, includeAppendix,
    JSON.stringify(lines),
  ]);

  useEffect(() => () => { if (previewUrl && previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  // Auto-Download wenn aus Angebotsliste mit ?download=1 aufgerufen
  useEffect(() => {
    if (loading) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('download') !== '1') return;
    if (!selectedCustomer) return;
    if (!lines.some(l => l.name && l.quantity > 0)) return;
    // Einmal triggern: download-Param entfernen
    const url = new URL(window.location.href);
    url.searchParams.delete('download');
    window.history.replaceState({}, '', url.toString());
    generatePDF();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, selectedCustomer?.id, lines]);



  const buildOfferSnapshot = () => ({
    ...(linkedLeadId ? { lead_id: linkedLeadId } : {}),
    offerNumber,
    caseNumber,
    offerDate,
    validUntil,
    salesAdvisor,
    leadSource,
    deliveryWeek,
    specialOffer,
    notes,
    includeAppendix,
    customer: selectedCustomer ? {
      id: selectedCustomer.id,
      company_name: selectedCustomer.company_name,
      contact_name: selectedCustomer.contact_name,
      email: selectedCustomer.email,
      phone: selectedCustomer.phone,
    } : null,
    priceMode,
    lines: lines.filter(l => l.name && l.quantity > 0),
    totals,
    payment: { type: payType, price: parseFloat(payPrice) || 0, down: parseFloat(payDown) || 0, discount: activeDiscount, discountInput: parseFloat(payDiscount) || 0, discountMode: payDiscountMode, term: payTerm, rate: parseFloat(payRate) || 0 },
    createdAt: new Date().toISOString(),
  });

  // Offene Unterschriftslinks zeigen immer das aktuelle, vollständige Angebots-PDF:
  // nach jedem Speichern wird das hinterlegte Dokument ersetzt (kein neuer Link, keine E-Mail).
  const refreshOpenSignPdfs = async (number: string) => {
    try {
      const { data: open } = await (supabase as any)
        .from('alix_sign_requests')
        .select('id')
        .eq('offer_number', number)
        .in('status', ['gesendet', 'geöffnet'])
        .limit(1);
      if (!open?.length) return;
      const fullDoc = await buildPDF();
      const pdf = fullDoc?.output('datauristring').split(',')[1];
      if (!pdf) return;
      await supabase.functions.invoke('alix-sign-create', {
        body: { action: 'refresh_pdf', offer_number: number, pdf_base64: pdf },
      });
    } catch { /* nicht blockierend */ }
  };

  const autosaveFingerprint = JSON.stringify({
    customerId, customerOverride, lines, offerDate, validUntil, salesAdvisor, leadSource,
    linkedLeadId, deliveryWeek, specialOffer, notes, includeAppendix, payType, payPrice,
    payDown, payDiscount, payDiscountMode, priceMode, payTerm, payRate,
  });
  const markOfferSaved = useOfferAutosave({
    ready: editorReady && !loading,
    canSave: !sofortMode && !isLockedForEdit && existingStatus === 'draft' && !confirming
      && !saveInFlight.current && !austriaTransfer && !newCustomerSaving && !!leadSource && !!selectedCustomer
      && lines.some(line => !!line.name && line.quantity > 0),
    fingerprint: autosaveFingerprint,
    initiallyDirty: !searchParams.get('edit'),
    onSave: async () => {
      const saved = await saveOffer(true);
      if (saved) toast.success('Angebot automatisch gespeichert.');
      return saved;
    },
  });

  const saveOffer = async (silent = false): Promise<boolean> => {
    if (saveInFlight.current) return false;
    if (austriaTransfer || newCustomerSaving) { toast.error('Bitte zuerst die Kundenanlage abschließen oder abbrechen.'); return false; }
    if (isLockedForEdit) { toast.error('Bereits erstelltes Angebot – Änderungen benötigen Freigabe durch Admin oder Super Admin.'); return false; }
    if (!leadSource) { toast.error('Bitte die Herkunft des Angebots auswählen.'); setStep(1); return false; }
    if (!selectedCustomer) { toast.error('Bitte zuerst einen Kunden auswählen.'); return false; }
    const validLines = lines.filter(l => l.name && l.quantity > 0);
    if (validLines.length === 0) { toast.error('Bitte mindestens eine Position erfassen.'); return false; }
    saveInFlight.current = true;
    try {
      // Wenn das Angebot neu ist (kein Eintrag in DB), eine "echte" Nummer aus
      // dem zentralen Nummernkreis ziehen (atomar, fortlaufend). Bei aktivem
      // Kreis ersetzt das die zur Vorschau gezogene Nummer.
      let effectiveOfferNumber = offerNumber;
      let effectiveCaseNumber = caseNumberRef.current ?? caseNumber;
      try {
        const existing = await getOffer(offerNumber);
        if (!existing) {
          // Stammnummer (Vorgangs-Nummer) sicherstellen – einmal pro Vorgang.
          // Bei deaktiviertem Master-Kreis liefert ensureCaseNumber `null` und
          // der Kreis 'offer' fällt automatisch auf seinen eigenen Zähler zurück.
          const cn = await ensureCaseNumber(effectiveCaseNumber);
          if (cn && cn !== effectiveCaseNumber) {
            effectiveCaseNumber = cn;
            caseNumberRef.current = cn;
            setCaseNumber(cn);
          }
          const nr = await nextNumber('offer', () => offerNumber, { caseNumber: effectiveCaseNumber });
          if (nr && nr !== offerNumber) {
            effectiveOfferNumber = nr;
            setOfferNumber(nr);
          }
        }
      } catch { /* fallback: alte Nummer behalten */ }

      const snap = { ...buildOfferSnapshot(), offerNumber: effectiveOfferNumber, caseNumber: effectiveCaseNumber };
      await upsertOffer(snap as any);
      markOfferSaved(autosaveFingerprint);
      try { localStorage.removeItem(draftKey); } catch {}
      // Lokale Kopie als Fallback weiter pflegen
      try {
        const KEY = 'alix_angebote_v1';
        const raw = localStorage.getItem(KEY);
        const list = raw ? JSON.parse(raw) : [];
        const idx = list.findIndex((o: any) => o.offerNumber === effectiveOfferNumber);
        if (idx >= 0) list[idx] = snap; else list.unshift(snap);
        localStorage.setItem(KEY, JSON.stringify(list));
      } catch {}
      // Snapshots aus Katalog-Picker mit finaler Angebotsnummer verknüpfen
      if (pendingSnapshotIds.length > 0) {
        try {
          await (supabase as any)
            .from('catalog_item_snapshots')
            .update({ used_in_type: 'offer', used_in_id: effectiveOfferNumber })
            .in('id', pendingSnapshotIds);
          setPendingSnapshotIds([]);
        } catch { /* nicht blockierend */ }
      }
      void refreshOpenSignPdfs(effectiveOfferNumber);
      if (!silent) toast.success('Angebot gespeichert. Zu finden unter Sales Management → Angebote.');
      return true;
    } catch (e: any) {
      toast.error('Speichern fehlgeschlagen: ' + (e?.message || 'Unbekannter Fehler'));
      return false;
    } finally {
      saveInFlight.current = false;
    }
  };

  // Super-Admin: Angebot selbst bestätigen → Status = 'order' + Auftrag in `orders` anlegen
  const confirmAsOrder = async () => {
    if (!sofortMode && !isSuperAdmin) { toast.error('Nur Super Admin darf Angebote selbst bestätigen.'); return; }
    if (!selectedCustomer) { toast.error('Bitte zuerst einen Kunden auswählen.'); return; }
    const validLines = lines.filter(l => l.name && l.quantity > 0);
    if (validLines.length === 0) { toast.error('Bitte mindestens eine Position erfassen.'); return; }
    const confirmMsg = sofortMode
      ? `Sofortauftrag ${offerNumber} jetzt anlegen?\n\nDamit wird ein neuer Auftrag im System erstellt.`
      : `Angebot ${offerNumber} jetzt anerkennen und als Auftrag übernehmen?\n\nDamit wird ein neuer Auftrag im System angelegt.`;
    const tenantBlock = tenantCreationBlock(tenantConfirmed, (selectedCustomer as any).source_system);
    if (tenantBlock) { toast.error(tenantBlock); return; }
    if (!confirm(confirmMsg)) return;


    setConfirming(true);
    try {
      // 1) Aktuellen Stand speichern (sichert finale Angebotsnummer / Stammnummer)
      const ok = await saveOffer(true);
      if (!ok) { setConfirming(false); return; }

      // 2) Auftragsnummer ziehen (zentraler Nummernkreis 'order', gekoppelt an die
      //    Vorgangs-Stammnummer aus Schritt 1 – Ref, da State hier noch veraltet wäre)
      const effCase = caseNumberRef.current ?? (await ensureCaseNumber(caseNumber));
      if (effCase && effCase !== caseNumberRef.current) { caseNumberRef.current = effCase; setCaseNumber(effCase); }
      const fallbackOrderNr = offerNumber.replace(/^ANG-/i, 'AUF-');
      const orderNr = (await nextNumber('order', () => fallbackOrderNr, { caseNumber: effCase })) || fallbackOrderNr;

      // 3) Auftrag in orders anlegen (nur wenn Auftragsnummer noch nicht existiert)
      const { data: dupe } = await supabase.from('orders').select('id').eq('order_number', orderNr).maybeSingle();
      if (dupe?.id) {
        toast.error(`Auftragsnummer ${orderNr} existiert bereits.`);
        setConfirming(false);
        return;
      }

      // Auftragsdatum = Anlagedatum des Auftrags (heute), NICHT das Angebotsdatum.
      // Das Angebotsdatum wird separat in raw_data.offer_date gespeichert.
      const orderDateIso = new Date().toISOString();
      let expectedShipmentIso: string | null = null;
      if (deliveryWeek) {
        const m = deliveryWeek.match(/^(\d{4})-W(\d{2})$/);
        if (m) {
          const year = parseInt(m[1], 10);
          const week = parseInt(m[2], 10);
          // ISO-Woche → Montag: 4. Januar liegt immer in KW 1
          const jan4 = new Date(Date.UTC(year, 0, 4));
          const jan4Dow = jan4.getUTCDay() || 7; // Mo=1..So=7
          const week1Monday = new Date(jan4);
          week1Monday.setUTCDate(jan4.getUTCDate() - (jan4Dow - 1));
          const monday = new Date(week1Monday);
          monday.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);
          expectedShipmentIso = monday.toISOString();
        }
      }

      const { data: orderRow, error: ordErr } = await supabase
        .from('orders')
        .insert({
          customer_id: selectedCustomer.id,
          order_number: orderNr,
          source_system: 'internal',
          order_status: 'offen',
          currency: 'EUR',
          total_amount: orderPurchasePrice(totals.gross, activeDiscount),
          order_date: orderDateIso,
          expected_shipment_date: expectedShipmentIso,
          case_number: caseNumberRef.current || caseNumber || null,
          salesperson_name: salesAdvisor || null,
          billing_address: (selectedCustomer as any).billing_address || null,
          shipping_address: (selectedCustomer as any).shipping_address || (selectedCustomer as any).billing_address || null,
          deposit_amount: parseFloat(payDown) || null,
          raw_data: { source: 'offer_confirmation', tenant_confirmation: { tenant: tenantLabel('internal'), source_system: 'internal', confirmed_at: new Date().toISOString() }, offer_number: offerNumber, offer_date: offerDate, delivery_week: deliveryWeek || null, payment: { type: payType, price: parseFloat(payPrice) || 0, down: parseFloat(payDown) || 0, discount: activeDiscount, discountInput: parseFloat(payDiscount) || 0, discountMode: payDiscountMode, term: payTerm, rate: parseFloat(payRate) || 0 } } as any,
        } as any)
        .select('id')
        .single();
      if (ordErr) throw ordErr;

      // 4) Order-Items übernehmen
      const itemsPayload = validLines.map((l, idx) => ({
        order_id: orderRow!.id,
        item_name: l.name,
        description: l.description || null,
        sku: l.sku || null,
        quantity: Number(l.quantity) || 0,
        rate: Number(l.rate) || 0,
        // Positionsrabatt: discount = Rabatt der ganzen Position, amount = Summe nach Rabatt
        discount: orderItemDiscountFields(l).discount,
        amount: orderItemDiscountFields(l).amount,
        tax_amount: orderItemDiscountFields(l).amount * ((Number(l.tax_percentage) || 0) / 100),
        item_order: idx + 1,
        // Gerätekonfiguration als dauerhafter Snapshot der Position
        ph_product_id: l.ph_product_id || null,
        ph_product_name: l.ph_product_name || null,
        product_image_url: l.product_image_url || l.image_url || null,
        device_color: l.device_color || null,
        ral_color_code: l.ral_color_code || null,
        laser_module_power: l.laser_module_power || null,
        raw_data: (l.device_color || l.laser_module_power || orderItemDiscountFields(l).line_discount) ? {
          ...((l.device_color || l.laser_module_power) ? { device_config: {
            product_id: l.ph_product_id || null,
            product_name: l.ph_product_name || l.name,
            product_image_url: l.product_image_url || l.image_url || null,
            device_color: l.device_color || null,
            ral_color_code: l.ral_color_code || null,
            laser_module_power: l.laser_module_power || null,
          } } : {}),
          ...(orderItemDiscountFields(l).line_discount ? { line_discount: orderItemDiscountFields(l).line_discount } : {}),
        } : null,
      }));

      if (itemsPayload.length > 0) {
        const { error: itErr } = await supabase.from('order_items').insert(itemsPayload as any);
        if (itErr) throw itErr;
      }

      // 5) Angebot als „angenommen / in Auftrag gewandelt" markieren
      await updateOfferStatus(offerNumber, 'order', new Date().toISOString());

      toast.success(sofortMode ? `Sofortauftrag angelegt – Auftrag ${orderNr}.` : `Angebot bestätigt – Auftrag ${orderNr} wurde angelegt.`);
      navigate(portal ? offersReturn : sofortMode ? '/auftraege' : '/verkauf/angebote');

    } catch (e: any) {
      toast.error('Bestätigung fehlgeschlagen: ' + (e?.message || 'Unbekannter Fehler'));
    } finally {
      setConfirming(false);
    }
  };



  const sendByEmail = async () => {
    if (!selectedCustomer) { toast.error('Bitte zuerst einen Kunden auswählen.'); return; }
    const email = selectedCustomer.email;
    if (!email) { toast.error('Kunde hat keine E-Mail-Adresse hinterlegt.'); return; }
    const doc = await buildPDF();
    if (!doc) return;
    if (!(await saveOffer(true))) return;
    const pdfBase64 = doc.output('datauristring').split(',')[1];
    const contactName = selectedCustomer.contact_name || selectedCustomer.company_name || 'Damen und Herren';
    const textBody = `Sehr geehrte/r ${contactName},\n\nanbei unser Angebot ${offerNumber} vom ${new Date(offerDate).toLocaleDateString('de-DE')}.\n\nGesamtbetrag: ${fmtMoney(orderPurchasePrice(totals.gross, activeDiscount))}${validUntil ? `\nGültig bis: ${new Date(validUntil).toLocaleDateString('de-DE')}` : ''}\n\nBei Rückfragen stehen wir Ihnen gerne zur Verfügung.\n\nMit freundlichen Grüßen\nIhr Alix-Team`;
    const htmlBody = textBody.replace(/\n/g, '<br/>');
    const t = toast.loading('Angebot wird versendet...');
    try {
      const { data, error } = await supabase.functions.invoke('send-mail', {
        body: {
          to_email: email,
          to_name: contactName,
          from_email: 'vertrieb@alixwork.de',
          from_name: 'Alix Vertrieb',
          subject: `Angebot ${offerNumber}`,
          bcc: ['rde@alix-lasers.com'],
          body_text: textBody,
          body_html: htmlBody,
          attachments: [{ filename: `${offerNumber}.pdf`, content: pdfBase64, content_type: 'application/pdf' }],
        },
      });
      if (error || (data as any)?.error) throw new Error(error?.message || (data as any)?.error);
      toast.success(`Angebot per E-Mail an ${email} gesendet.`, { id: t });
    } catch (e: any) {
      toast.error('E-Mail-Versand fehlgeschlagen: ' + (e?.message || 'Unbekannter Fehler'), { id: t });
    }
  };

  const sendForSignature = async (sendEmail = true) => {
    if (creatingSignLink) return;
    if (!selectedCustomer) { toast.error('Bitte zuerst einen Kunden auswählen.'); return; }
    const email = selectedCustomer.email;
    if (!email) { toast.error('Kunde hat keine E-Mail-Adresse hinterlegt.'); return; }
    // Die Unterschrift erzeugt den Auftrag automatisch – der Mandant wird deshalb hier bestätigt.
    const tenantBlock = tenantCreationBlock(tenantConfirmed, (selectedCustomer as any).source_system);
    if (tenantBlock) { toast.error(tenantBlock); return; }
    setSignLink('');
    if (!(await saveOffer(true))) return;
    setCreatingSignLink(true);
    const t = toast.loading('Alix Sign Anfrage wird erstellt...');
    try {
      const snap = buildOfferSnapshot();
      // Dasselbe Angebots-PDF wie beim Drucken/Download anhängen (inkl. Rabatt,
      // Anmerkungen, Farbe/Lasermodul). Kein Ersatzformular: lieber abbrechen,
      // als dem Kunden ein anderes Formular zu schicken.
      let signPdfBase64: string | null = null;
      try {
        const fullDoc = await buildPDF();
        if (fullDoc) signPdfBase64 = fullDoc.output('datauristring').split(',')[1] || null;
      } catch { signPdfBase64 = null; }
      if (!signPdfBase64) {
        toast.error('Das Angebots-PDF konnte nicht erstellt werden. Es wurde kein Unterschriftslink versendet.', { id: t });
        return;
      }
      const { data, error } = await supabase.functions.invoke('alix-sign-create', {
        body: {
          offer_number: offerNumber,
          offer_payload: snap,
          pdf_base64: signPdfBase64,
          customer_id: selectedCustomer.id,
          customer_email: email,
          customer_name: selectedCustomer.contact_name || selectedCustomer.company_name,
          base_url: 'https://alixwork.de',
          expires_days: 14,
          send_email: sendEmail,
        },
      });
      if (error || (data as any)?.error) throw new Error(error?.message || (data as any)?.error);
      const url = (data as any)?.sign_url;
      if (!url) throw new Error('Kein Unterschriftslink zurückgegeben.');
      setSignLink(url);
      let copied = false;
      try { await navigator.clipboard.writeText(url); copied = true; } catch {}
      toast.success(sendEmail
        ? `Signatur-Link an ${email} gesendet${copied ? ' (Link in Zwischenablage kopiert)' : ''}.`
        : `ALIX SIGN erstellt – keine E-Mail versendet.${copied ? ' Link in Zwischenablage kopiert.' : ''}`, { id: t });
    } catch (e: any) {
      toast.error('Alix Sign fehlgeschlagen: ' + (e?.message || 'Unbekannter Fehler'), { id: t });
    } finally {
      setCreatingSignLink(false);
    }
  };

  // ---- Schritt-für-Schritt-Assistent -------------------------------------
  const STEP_TITLES = ['Angebotsdaten', 'Kunde', 'Positionen', 'Zahlung & Abschluss'];

  const stepValid = (s: number): string | null => {
    if (s === 1) {
      if (!offerNumber.trim()) return 'Bitte eine Nummer vergeben.';
      if (!offerDate) return 'Bitte ein Datum wählen.';
      if (!leadSource) return 'Bitte die Herkunft auswählen.';
      return null;
    }
    if (s === 2) {
      if (!selectedCustomer) return 'Bitte einen Kunden auswählen oder neu anlegen.';
      return null;
    }
    if (s === 3) {
      if (!lines.some(l => l.name && Number(l.quantity) > 0)) return 'Bitte mindestens eine Position erfassen.';
      const incomplete = lines.find(l => l.name && (l.ph_product_id || matchPhDevice(l)) && !deviceConfigComplete(l));
      if (incomplete) return `Bitte die Gerätekonfiguration für „${incomplete.name}" vervollständigen.`;
      return null;
    }
    return null;
  };

  const goNext = async () => {
    const err = stepValid(step);
    if (err) { toast.error(err); return; }
    // Ab Schritt 3 lässt sich der Entwurf speichern (Kunde + Position vorhanden)
    if (step === 3 && !sofortMode && !isLockedForEdit) {
      setStepSaving(true);
      try { await saveOffer(true); } catch { /* Entwurf bleibt lokal erhalten */ }
      setStepSaving(false);
    }
    setStep(s => Math.min(4, s + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goStep = (s: number) => {
    if (s > step) {
      for (let i = step; i < s; i++) {
        const err = stepValid(i);
        if (err) { toast.error(err); return; }
      }
    }
    setStep(s);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderStepper = () => (
    <div className="rounded-xl border border-border bg-card card-glow p-3">
      <div className="flex items-center gap-2 overflow-x-auto">
        {STEP_TITLES.map((title, idx) => {
          const n = idx + 1;
          const active = n === step;
          const done = n < step;
          return (
            <Fragment key={title}>
              <button
                type="button"
                onClick={() => goStep(n)}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors ${
                  active ? 'bg-primary/15 text-primary font-semibold'
                  : done ? 'text-foreground hover:bg-secondary/60'
                  : 'text-muted-foreground hover:bg-secondary/40'
                }`}
              >
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                  active ? 'bg-primary text-primary-foreground'
                  : done ? 'bg-emerald-600 text-white'
                  : 'bg-secondary text-muted-foreground'
                }`}>
                  {done ? <CheckCircle2 className="w-3.5 h-3.5" /> : n}
                </span>
                <span className="hidden sm:inline">{title}</span>
              </button>
              {n < STEP_TITLES.length && <div className="h-px flex-1 min-w-[12px] bg-border" />}
            </Fragment>
          );
        })}
      </div>
    </div>
  );

  const renderStepNav = () => (
    <div className="sticky top-0 z-30 -mx-4 lg:-mx-5 px-4 lg:px-5 py-3 mb-2 border-b border-border bg-background/95 backdrop-blur flex items-center justify-between gap-3">
      <Button
        variant="outline"
        className="gap-2 border-border min-h-[48px]"
        onClick={() => goStep(Math.max(1, step - 1))}
        disabled={step === 1}
      >
        <ArrowLeft className="w-4 h-4" /> Zurück
      </Button>
      <span className="text-xs text-muted-foreground hidden sm:block">
        Schritt {step} von {STEP_TITLES.length} · {STEP_TITLES[step - 1]}
      </span>
      {step < 4 ? (
        <Button onClick={goNext} disabled={stepSaving} className="gold-gradient text-primary-foreground gap-2 min-h-[48px]">
          {stepSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          {step === 3 ? 'Speichern & weiter' : 'Weiter'}
        </Button>
      ) : <span />}
    </div>
  );


  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-5 animate-fade-in space-y-4 max-w-4xl max-h-[calc(100vh-4rem)] overflow-y-auto overscroll-contain">
      <div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate(offersReturn)}
          className="mb-3 -ml-2 text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="w-4 h-4 mr-1.5" />
          Zurück
        </Button>
        <h1 className="text-xl font-display font-bold text-foreground flex items-center gap-2">
          {sofortMode ? <Zap className="w-6 h-6 text-primary" /> : <FilePlus className="w-6 h-6 text-primary" />}
          {searchParams.get('edit') ? 'Angebot bearbeiten' : sofortMode ? 'Sofortauftrag erstellen' : 'Angebot erstellen'}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">{searchParams.get('edit') ? searchParams.get('edit') : sofortMode ? 'Erstellen Sie direkt einen Auftrag ohne vorheriges Angebot.' : 'Erstellen Sie ein neues Angebot für einen Kunden.'}</p>

      </div>

      {isLockedForEdit && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex items-start gap-2">
          <span className="text-lg leading-none">🔒</span>
          <div>
            <div className="font-semibold">Angebot gesperrt</div>
            <div className="text-amber-200/80">
              Dieses Angebot wurde bereits erstellt. Änderungen können nur von <b>Admin</b> oder <b>Super Admin</b> vorgenommen werden.
              Bitte fordere eine Freigabe an – nach Freigabe kannst du das Angebot erneut speichern oder als PDF herunterladen.
            </div>
          </div>
        </div>
      )}






      {(/* Abschnitt 1 */ true) && (
      <>
      <div className="rounded-xl border border-border bg-card card-glow p-4 grid gap-3 md:grid-cols-3">

        <div>
          <Label>{sofortMode ? 'Auftragsnummer' : 'Angebotsnummer'}</Label>
          <Input value={offerNumber} onChange={e => setOfferNumber(e.target.value)} className="bg-secondary border-border mt-1.5" />
        </div>
        <div>
          <Label>{sofortMode ? 'Auftragsdatum' : 'Angebotsdatum'}</Label>
          <Input type="date" value={offerDate} onChange={e => setOfferDate(e.target.value)} className="bg-secondary border-border mt-1.5" />
        </div>

        <div>
          <Label>Gültig bis</Label>
          <Input type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)} className="bg-secondary border-border mt-1.5" />
        </div>
        <div>
          <Label>Herkunft <span className="text-destructive">*</span></Label>
          <Select value={leadSource} onValueChange={setLeadSource}>
            <SelectTrigger className={`bg-secondary border-border mt-1.5 ${!leadSource ? 'border-destructive/60' : ''}`}><SelectValue placeholder="Bitte wählen" /></SelectTrigger>
            <SelectContent>
              {LEAD_SOURCES.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Verkaufsberater</Label>
          <Input
            value={salesAdvisor}
            onChange={e => setSalesAdvisor(e.target.value)}
            placeholder="Name des Beraters"
            className="bg-secondary border-border mt-1.5"
          />
        </div>
        <div>
          <Label>Voraussichtlicher Liefertermin (KW)</Label>
          <div className="flex gap-2 mt-1.5">
            <Input
              type="week"
              value={deliveryWeek}
              onChange={e => setDeliveryWeek(e.target.value)}
              placeholder="z.B. 2026-W24"
              className="bg-secondary border-border text-foreground dark:[color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-100 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:brightness-0 [&::-webkit-calendar-picker-indicator]:invert"
            />
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline" size="icon" className="shrink-0">
                  <CalendarIcon className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0 pointer-events-auto" align="end">
                <Calendar
                  mode="single"
                  initialFocus
                  onSelect={(d) => {
                    if (!d) return;
                    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
                    const dayNum = date.getUTCDay() || 7;
                    date.setUTCDate(date.getUTCDate() + 4 - dayNum);
                    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
                    const weekNr = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
                    setDeliveryWeek(`${date.getUTCFullYear()}-W${String(weekNr).padStart(2, '0')}`);
                  }}
                  className="p-3 pointer-events-auto"
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>
        <div className="md:col-span-3">
          <Label>Zusätzliche Vereinbarungen</Label>
          <Textarea
            value={specialOffer}
            onChange={e => setSpecialOffer(e.target.value)}
            placeholder="z.B. -10% Frühbucher-Rabatt, kostenlose Einweisung, …"
            className="bg-secondary border-border mt-1.5 min-h-[72px]"
          />
        </div>
      </div>

      {/* Aus Anfrage übernehmen */}

      <div className="rounded-xl border border-border bg-card card-glow p-4">
        <button
          type="button"
          onClick={openLeadsPanel}
          className="w-full flex items-center justify-between text-left"
        >
          <span className="flex items-center gap-2 font-semibold text-foreground">
            <Inbox className="w-4 h-4 text-primary" />
            Aus Anfrage übernehmen
            <span className="text-xs font-normal text-muted-foreground">
              (Kundendaten & Notizen aus einer Sales-Lead-Anfrage übernehmen)
            </span>
          </span>
          <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${leadsOpen ? 'rotate-180' : ''}`} />
        </button>

        {leadsOpen && (
          <div className="mt-4 space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Anfrage suchen (Name, Firma, E-Mail, Telefon)..."
                value={leadSearch}
                onChange={e => setLeadSearch(e.target.value)}
                className="pl-10 bg-secondary border-border"
              />
            </div>
            <div className="max-h-72 overflow-auto border border-border rounded-lg divide-y divide-border">
              {leadsLoading ? (
                <div className="p-6 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-primary" />
                </div>
              ) : filteredLeads.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground text-center">Keine Anfragen gefunden.</p>
              ) : filteredLeads.map(l => {
                const full = `${l.first_name ?? ''} ${l.last_name ?? ''}`.trim() || '—';
                return (
                  <button
                    key={l.id}
                    onClick={() => applyLead(l)}
                    className="w-full text-left p-3 hover:bg-secondary/50 transition-colors text-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium text-foreground truncate">
                        {full}{l.company ? ` · ${l.company}` : ''}
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        {typeof l.lead_score === 'number' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/15 text-primary">
                            {l.score_category ?? 'Score'} {l.lead_score}
                          </span>
                        )}
                        <span className="text-[10px] text-muted-foreground">
                          {new Date(l.created_at).toLocaleDateString('de-DE')}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {l.email || '—'}{l.phone ? ` · ${l.phone}` : ''}
                      {l.requested_products ? ` · ${l.requested_products}` : ''}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      </>
      )}



      {(/* Abschnitt 2 */ true) && (
      <div className="rounded-xl border border-border bg-card card-glow p-4 space-y-3">
        <h2 className="font-semibold text-foreground">Kunde</h2>

        {selectedCustomer && !austriaTransfer ? (
          <div className="p-4 rounded-lg bg-secondary border border-border space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <p className="font-semibold text-foreground text-base">
                  {selectedCustomer.company_name || selectedCustomer.contact_name}
                </p>
                {selectedCustomer.company_name && selectedCustomer.contact_name && (
                  <p className="text-sm text-foreground/80">z.Hd. {selectedCustomer.contact_name}</p>
                )}
                {selectedCustomer.external_customer_id && (
                  <p className="text-[11px] text-muted-foreground font-mono">Kunden-Nr.: {selectedCustomer.external_customer_id}</p>
                )}
                {Object.keys(customerOverride).length > 0 && !editingCustomer && (
                  <p className="text-[11px] text-primary">Daten für dieses Angebot angepasst</p>
                )}
              </div>
              <div className="flex gap-1">
                {!editingCustomer && (
                  <Button variant="ghost" size="sm" onClick={startEditCustomer}>
                    <Pencil className="w-3.5 h-3.5 mr-1" />Bearbeiten
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setCustomerId('')}>Ändern</Button>
              </div>
            </div>

            {editingCustomer ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm" data-1p-ignore="true" data-lpignore="true" data-bwignore="true" data-form-type="other">
                <div>
                  <Label className="text-[11px] uppercase">Firma</Label>
                  <Input {...noAutofillInputProps('edit-company')} value={draft.company_name ?? ''} onChange={e => setDraft({ ...draft, company_name: e.target.value })} className="bg-card border-border h-8 mt-1" />
                </div>
                <div>
                  <Label className="text-[11px] uppercase">Ansprechpartner</Label>
                  <Input {...noAutofillInputProps('edit-contact')} value={draft.contact_name ?? ''} onChange={e => setDraft({ ...draft, contact_name: e.target.value })} className="bg-card border-border h-8 mt-1" />
                </div>
                <div>
                  <Label className="text-[11px] uppercase">E-Mail</Label>
                  <Input {...noAutofillInputProps('edit-mail')} type="text" inputMode="email" value={draft.email ?? ''} onChange={e => setDraft({ ...draft, email: e.target.value })} className="bg-card border-border h-8 mt-1" />
                </div>
                <div>
                  <Label className="text-[11px] uppercase">Telefon</Label>
                  <Input {...noAutofillInputProps('edit-phone')} type="tel" value={draft.phone ?? ''} onChange={e => setDraft({ ...draft, phone: e.target.value })} className="bg-card border-border h-8 mt-1" />
                </div>

                <div className="sm:col-span-2 mt-2 text-[11px] uppercase tracking-wide text-muted-foreground">Rechnungsadresse</div>
                <div className="sm:col-span-2">
                  <Input {...noAutofillInputProps('edit-ba-street')} placeholder="Straße / Adresse" value={draft.ba_address ?? ''} onChange={e => setDraft({ ...draft, ba_address: e.target.value })} className="bg-card border-border h-8" />
                </div>
                <div className="sm:col-span-2">
                  <Input {...noAutofillInputProps('edit-ba-extra')} placeholder="Adresszusatz" value={draft.ba_street2 ?? ''} onChange={e => setDraft({ ...draft, ba_street2: e.target.value })} className="bg-card border-border h-8" />
                </div>
                <Input {...noAutofillInputProps('edit-ba-zip')} placeholder="PLZ" value={draft.ba_zip ?? ''} onChange={e => setDraft({ ...draft, ba_zip: e.target.value })} className="bg-card border-border h-8" />
                <Input {...noAutofillInputProps('edit-ba-city')} placeholder="Ort" value={draft.ba_city ?? ''} onChange={e => setDraft({ ...draft, ba_city: e.target.value })} className="bg-card border-border h-8" />
                <Input {...noAutofillInputProps('edit-ba-country')} placeholder="Land" value={draft.ba_country ?? ''} onChange={e => setDraft({ ...draft, ba_country: e.target.value })} className="bg-card border-border h-8 sm:col-span-2" />

                <div className="sm:col-span-2 mt-2 text-[11px] uppercase tracking-wide text-muted-foreground">Lieferadresse (optional)</div>
                <div className="sm:col-span-2">
                  <Input {...noAutofillInputProps('edit-sa-street')} placeholder="Straße / Adresse" value={draft.sa_address ?? ''} onChange={e => setDraft({ ...draft, sa_address: e.target.value })} className="bg-card border-border h-8" />
                </div>
                <div className="sm:col-span-2">
                  <Input {...noAutofillInputProps('edit-sa-extra')} placeholder="Adresszusatz" value={draft.sa_street2 ?? ''} onChange={e => setDraft({ ...draft, sa_street2: e.target.value })} className="bg-card border-border h-8" />
                </div>
                <Input {...noAutofillInputProps('edit-sa-zip')} placeholder="PLZ" value={draft.sa_zip ?? ''} onChange={e => setDraft({ ...draft, sa_zip: e.target.value })} className="bg-card border-border h-8" />
                <Input {...noAutofillInputProps('edit-sa-city')} placeholder="Ort" value={draft.sa_city ?? ''} onChange={e => setDraft({ ...draft, sa_city: e.target.value })} className="bg-card border-border h-8" />
                <Input {...noAutofillInputProps('edit-sa-country')} placeholder="Land" value={draft.sa_country ?? ''} onChange={e => setDraft({ ...draft, sa_country: e.target.value })} className="bg-card border-border h-8 sm:col-span-2" />


                <div className="sm:col-span-2 flex flex-wrap justify-end gap-2 pt-2 border-t border-border">
                  <Button variant="ghost" size="sm" onClick={() => setEditingCustomer(false)}>
                    <X className="w-3.5 h-3.5 mr-1" />Abbrechen
                  </Button>
                  <Button variant="outline" size="sm" onClick={applyDraftLocal}>
                    <Save className="w-3.5 h-3.5 mr-1" />Nur für dieses Angebot
                  </Button>
                  <Button size="sm" onClick={saveDraftToCustomer} disabled={savingCustomer} className="gold-gradient text-primary-foreground">
                    {savingCustomer ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
                    In Stammdaten speichern
                  </Button>
                </div>
              </div>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="space-y-1">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Kontakt</p>
                {selectedCustomer.email && <p className="text-foreground">{selectedCustomer.email}</p>}
                {selectedCustomer.phone && <p className="text-foreground">{selectedCustomer.phone}</p>}
                {!selectedCustomer.email && !selectedCustomer.phone && <p className="text-muted-foreground">—</p>}
              </div>
              {(() => {
                const ba: any = selectedCustomer.billing_address || {};
                const has = ba.address || ba.zip || ba.city || ba.country;
                return (
                  <div className="space-y-1">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Rechnungsadresse</p>
                    {has ? (
                      <div className="text-foreground leading-snug">
                        {ba.address && <p>{ba.address}</p>}
                        {ba.street2 && <p>{ba.street2}</p>}
                        {(ba.zip || ba.city) && <p>{[ba.zip, ba.city].filter(Boolean).join(' ')}</p>}
                        {ba.country && <p>{ba.country}</p>}
                      </div>
                    ) : (
                      <p className="text-muted-foreground">—</p>
                    )}
                  </div>
                );
              })()}
              {(() => {
                const sa: any = selectedCustomer.shipping_address || {};
                const ba: any = selectedCustomer.billing_address || {};
                const has = sa.address || sa.zip || sa.city;
                const same =
                  has &&
                  sa.address === ba.address && sa.zip === ba.zip && sa.city === ba.city;
                if (!has || same) return null;
                return (
                  <div className="space-y-1 sm:col-span-2">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Lieferadresse</p>
                    <div className="text-foreground leading-snug">
                      {sa.address && <p>{sa.address}</p>}
                      {sa.street2 && <p>{sa.street2}</p>}
                      {(sa.zip || sa.city) && <p>{[sa.zip, sa.city].filter(Boolean).join(' ')}</p>}
                      {sa.country && <p>{sa.country}</p>}
                    </div>
                  </div>
                );
              })()}
            </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Kunde suchen (Name, E-Mail)..."
                  value={customerSearch}
                  onChange={e => setCustomerSearch(e.target.value)}
                  className="pl-10 bg-secondary border-border"
                />
              </div>
              <Button type="button" variant="outline" onClick={() => { setAustriaTransfer(null); setTransferConfirmed(false); setNewCustomerOpen(open => !open); }}>
                <UserPlus className="w-4 h-4 mr-2" /> Neuer Kunde
              </Button>
            </div>
            {newCustomerOpen && (
              <div className="rounded-lg border border-border bg-secondary/40 p-4 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold text-foreground">{austriaTransfer ? 'Deutschen Kunden für neuen Vorgang anlegen' : 'Neuen Kunden anlegen'}</h3>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setNewCustomerOpen(false); setAustriaTransfer(null); setTransferConfirmed(false); }} disabled={newCustomerSaving}>
                    <X className="w-4 h-4 mr-1" /> Schließen
                  </Button>
                </div>
                {austriaTransfer && <label className="flex items-start gap-2 text-sm">
                  <Checkbox checked={transferConfirmed} onCheckedChange={v => setTransferConfirmed(v === true)} />
                  <span>Ich bestätige die separate Kundenanlage unter Alix Deutschland und einen neuen Vorgang. Der Austria-Bestand bleibt unverändert.</span>
                </label>}
                <div className="grid gap-3 sm:grid-cols-2" data-1p-ignore="true" data-lpignore="true" data-bwignore="true" data-form-type="other">
                  <div className="sm:col-span-2">
                    <Label>Firma</Label>
                    <Input {...noAutofillInputProps('company')} value={newCustomer.company_name} onChange={e => setNewCustomer(p => ({ ...p, company_name: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div>
                    <Label>Ansprechpartner</Label>
                    <Input {...noAutofillInputProps('contact')} value={newCustomer.contact_name} onChange={e => setNewCustomer(p => ({ ...p, contact_name: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div>
                    <Label>E-Mail</Label>
                    <Input {...noAutofillInputProps('mail')} type="text" inputMode="email" value={newCustomer.email} onChange={e => setNewCustomer(p => ({ ...p, email: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div>
                    <Label>Telefon</Label>
                    <Input {...noAutofillInputProps('phone')} type="tel" value={newCustomer.phone} onChange={e => setNewCustomer(p => ({ ...p, phone: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>Straße</Label>
                    <Input {...noAutofillInputProps('street')} value={newCustomer.ba_address} onChange={e => setNewCustomer(p => ({ ...p, ba_address: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>Adresszusatz</Label>
                    <Input {...noAutofillInputProps('extra')} value={newCustomer.ba_street2} onChange={e => setNewCustomer(p => ({ ...p, ba_street2: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div>
                    <Label>PLZ</Label>
                    <Input {...noAutofillInputProps('zip')} inputMode="numeric" value={newCustomer.ba_zip} onChange={e => setNewCustomer(p => ({ ...p, ba_zip: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div>
                    <Label>Ort</Label>
                    <Input {...noAutofillInputProps('city')} value={newCustomer.ba_city} onChange={e => setNewCustomer(p => ({ ...p, ba_city: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>Land</Label>
                    <Input {...noAutofillInputProps('country')} value={newCustomer.ba_country} onChange={e => setNewCustomer(p => ({ ...p, ba_country: e.target.value }))} className="mt-1.5 bg-card border-border" />
                  </div>
                </div>
                <div className="flex justify-end gap-2 border-t border-border pt-3">
                  <Button variant="outline" onClick={() => { setNewCustomerOpen(false); setAustriaTransfer(null); setTransferConfirmed(false); }} disabled={newCustomerSaving}>Abbrechen</Button>
                  <Button onClick={createNewCustomer} disabled={newCustomerSaving || (!!austriaTransfer && !transferConfirmed)}>
                    {newCustomerSaving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <UserPlus className="w-4 h-4 mr-2" />}
                    {austriaTransfer ? 'Deutschen Kunden anlegen & neuen Vorgang starten' : 'Anlegen & übernehmen'}
                  </Button>
                </div>
              </div>
            )}
            {customerSearch.trim() && (
              <div className="max-h-64 overflow-auto border border-border rounded-lg divide-y divide-border">
                {filteredCustomers.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground text-center">
                    {customerSearchLoading ? 'Suche läuft …' : 'Keine Kunden gefunden. Über „Neuer Kunde" anlegen.'}
                  </p>
                ) : filteredCustomers.map(c => (
                  <button
                    key={c.id}
                    onClick={() => setCustomerId(c.id)}
                    className="w-full text-left p-3 hover:bg-secondary/50 transition-colors text-sm"
                  >
                    <p className="font-medium text-foreground">{c.company_name || c.contact_name}</p>
                    <p className="text-xs text-muted-foreground">{c.contact_name} · {c.email}</p>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      )}

      {(/* Abschnitt 3 */ true) && (

      <div className="rounded-xl border border-border bg-card card-glow p-4 space-y-3">

        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-foreground">Positionen</h2>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setKatalogPickerOpen(true)}>
              <BookOpen className="w-4 h-4 mr-1" /> Aus Katalog
            </Button>
            <Button variant="outline" size="sm" onClick={() => setLines(prev => [...prev, newLine()])}>
              <Plus className="w-4 h-4 mr-1" /> Leere Zeile
            </Button>
          </div>
        </div>
        <DeviceConfigDialog
          open={configOpen}
          target={configTarget}
          onOpenChange={(v) => { setConfigOpen(v); if (!v) { setPendingItem(null); setConfigLineId(null); } }}
          onConfirm={applyDeviceConfig}
        />
        <KatalogPickerDialog

          open={katalogPickerOpen}
          onOpenChange={setKatalogPickerOpen}
          usedInType="offer_draft"
          onPicked={(picked: KatalogPickResult[]) => {
            const newSnapIds = picked.map(p => p.snapshot_id).filter(Boolean) as string[];
            if (newSnapIds.length) setPendingSnapshotIds(prev => [...prev, ...newSnapIds]);
            setLines(prev => [
              ...prev.filter(l => l.name || l.sku || l.rate),
              ...picked.map(p => ({
                id: crypto.randomUUID(),
                item_id: p.item_id,
                name: p.name,
                description: p.description,
                long_text: p.long_text,
                image_url: p.image_url,
                snapshot_id: p.snapshot_id,
                sku: p.sku,
                quantity: p.quantity,
                rate: p.rate,
                tax_percentage: p.tax_percentage,
              })),
            ]);
          }}
        />

        <div
          className="relative z-20"
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setItemListOpen(false); }}
        >
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Artikel aus Katalog hinzufügen (Name, SKU)..."
            value={itemSearch}
            onFocus={() => setItemListOpen(true)}
            onClick={() => setItemListOpen(true)}
            onChange={e => { setItemSearch(e.target.value); setItemListOpen(true); }}
            className="pl-10 bg-secondary border-border"
          />
          {(itemListOpen || itemSearch) && (
            <div
              className="absolute left-0 right-0 top-full mt-2 overflow-hidden rounded-lg border border-border bg-card shadow-lg"
              onWheel={e => e.stopPropagation()}
            >
              <div className="bg-card/95 backdrop-blur px-3 py-1.5 text-[11px] text-muted-foreground border-b border-border flex items-center justify-between gap-3">
                <span>{itemSearch ? `${filteredItems.length} Treffer` : `Vorauswahl · ${filteredItems.length} von ${items.length} Artikeln`} · Geräte zuerst</span>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={onlyPhDevices}
                      onChange={e => setOnlyPhDevices(e.target.checked)}
                      className="accent-primary h-3 w-3"
                    />
                    Nur Geräte (Product Hub)
                  </label>
                  <button
                    type="button"
                    onClick={() => { setItemSearch(''); setItemListOpen(false); }}
                    className="text-muted-foreground hover:text-foreground"
                  >Schließen</button>
                </div>
              </div>
              <ScrollArea className="h-80">
                {filteredItems.length === 0 ? (
                  <p className="p-3 text-sm text-muted-foreground text-center">
                    {itemSearching ? 'Suche läuft…' : items.length === 0 ? 'Katalog wird geladen…' : 'Keine Artikel gefunden.'}
                  </p>
                ) : filteredItems.map(i => (
                  <button
                    key={i.id}
                    onClick={() => addItem(i)}
                    className="w-full text-left p-3 hover:bg-secondary/50 transition-colors text-sm flex items-center gap-3"
                  >
                    {(i as any).image_url ? (
                      <img src={(i as any).image_url} alt={i.name} loading="lazy"
                        className="h-10 w-12 rounded bg-white object-contain shrink-0 p-0.5" />
                    ) : i._ph ? (
                      <div className="h-10 w-12 rounded border border-dashed border-amber-500/50 shrink-0" />
                    ) : null}
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-foreground truncate">
                        {i.name}
                        {i._ph && (
                          <span className="ml-2 text-[10px] uppercase text-primary border border-primary/50 rounded px-1 py-0.5">Gerät</span>
                        )}
                        {i.status && i.status !== 'active' && (
                          <span className="ml-2 text-[10px] uppercase text-muted-foreground border border-border rounded px-1 py-0.5">inaktiv</span>
                        )}
                      </span>
                      {(() => {
                        const hub = Number((i as any)._phPrice ?? matchPhDevice(i)?.netPrice ?? 0);
                        const promo = (i as any)._phPromo ?? matchPhDevice(i)?.promoName ?? null;
                        const shown = hub > 0 ? hub : Number(i.rate || 0);
                        return (
                          <span className="block text-xs text-muted-foreground">
                            {i.sku} · {fmtMoney(shown)} netto
                            {hub > 0 && <span className="ml-1 text-primary">(Product Hub)</span>}
                            {promo && <span className="ml-1 text-amber-500">· {promo}</span>}
                          </span>
                        );
                      })()}

                    </span>
                  </button>

                ))}
              </ScrollArea>
            </div>
          )}
        </div>


        <div className="flex items-center justify-end gap-2 pb-2">
          <span className="text-xs text-muted-foreground">Preiseingabe:</span>
          <div className="inline-flex rounded-lg border border-border overflow-hidden">
            <button
              type="button"
              onClick={() => setPriceMode('gross')}
              className={`px-3 py-1 text-xs ${priceMode === 'gross' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}
            >
              Brutto
            </button>
            <button
              type="button"
              onClick={() => setPriceMode('net')}
              className={`px-3 py-1 text-xs ${priceMode === 'net' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}
            >
              Netto
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary/40 text-muted-foreground">
                <th className="text-left p-2 font-medium">Artikel</th>
                <th className="text-left p-2 font-medium w-24">Menge</th>
                <th className="text-left p-2 font-medium w-32">Einzelpreis ({priceMode === 'gross' ? 'brutto' : 'netto'})</th>
                <th className="text-left p-2 font-medium w-20">MwSt %</th>
                <th className="text-left p-2 font-medium w-40">Rabatt</th>
                <th className="text-right p-2 font-medium w-32">Summe</th>
                <th className="w-10"></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, index) => (
                <Fragment key={l.id}>
                  <tr className="align-top">
                    <td className="p-2">
                      <Input
                        value={l.name}
                        placeholder="Artikelname"
                        onChange={e => updateLine(l.id, { name: e.target.value })}
                        className="bg-secondary border-border h-8"
                      />
                    </td>
                    <td className="p-2">
                      <Input
                        type="number"
                        min={0}
                        value={l.quantity}
                        onChange={e => updateLine(l.id, { quantity: Number(e.target.value) })}
                        className="bg-secondary border-border h-8"
                      />
                    </td>
                    <td className="p-2">
                      <Input
                        type="number"
                        min={0}
                        step={0.01}
                        value={l.rate}
                        onChange={e => updateLine(l.id, { rate: Number(e.target.value) })}
                        className="bg-secondary border-border h-8"
                      />
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        {Number(l.tax_percentage) > 0 ? (priceMode === 'gross' ? 'inkl. MwSt' : 'zzgl. MwSt') : 'netto'}
                      </p>
                    </td>
                    <td className="p-2">
                      <Input
                        type="number"
                        min={0}
                        value={l.tax_percentage}
                        onChange={e => updateLine(l.id, { tax_percentage: Number(e.target.value) })}
                        className="bg-secondary border-border h-8"
                      />
                    </td>
                    <td className="p-2">
                      <LineDiscountInput
                        mode={l.discount_mode}
                        value={l.discount_value}
                        disabled={isLockedForEdit}
                        label={`Rabatt Position ${index + 1}`}
                        onChange={({ mode, value }) => updateLine(l.id, { discount_mode: mode, discount_value: value })}
                      />
                      {calcLineDiscount(l).hasDiscount && (
                        <p className="text-[10px] text-emerald-400 mt-0.5">
                          −{fmtMoney(calcLineDiscount(l).unitDiscount)} je Stück · neu {fmtMoney(calcLineDiscount(l).unitPrice)}
                        </p>
                      )}
                    </td>
                    <td className="p-2 text-right font-medium text-foreground" rowSpan={2}>
                      {(() => {
                        const c = lineCalc(l);
                        const tax = Number(l.tax_percentage) || 0;
                        const d = calcLineDiscount(l);
                        return <>
                          {d.hasDiscount && (() => { const o = lineCalc({ ...l, discount_value: 0 }); return <div className="text-xs text-muted-foreground line-through">{fmtMoney(tax > 0 ? o.gross : o.net)}</div>; })()}
                          <span>{fmtMoney(tax > 0 ? c.gross : c.net)}</span>
                        </>;
                      })()}
                    </td>
                    <td className="p-2" rowSpan={2}>
                      <div className="flex flex-col items-center gap-1">
                      <Button type="button" variant="ghost" size="icon" className="h-8 w-8"
                        aria-label={`Position ${index + 1} nach oben verschieben`}
                        title="Position nach oben verschieben"
                        disabled={index === 0 || isLockedForEdit}
                        onClick={() => reorderLine(l.id, -1)}>
                        <ArrowUp className="w-3.5 h-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="h-8 w-8"
                        aria-label={`Position ${index + 1} nach unten verschieben`}
                        title="Position nach unten verschieben"
                        disabled={index === lines.length - 1 || isLockedForEdit}
                        onClick={() => reorderLine(l.id, 1)}>
                        <ArrowDown className="w-3.5 h-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => removeLine(l.id)}>
                        <Trash2 className="w-3.5 h-3.5 text-destructive" />
                      </Button>
                      </div>
                    </td>
                  </tr>
                  <tr className="border-b border-border">
                    <td className="px-2 pb-3" colSpan={5}>
                      <Textarea
                        value={l.description}
                        placeholder="Beschreibung (optional)"
                        onChange={e => updateLine(l.id, { description: e.target.value })}
                        rows={Math.max(2, (l.description?.split('\n').length || 1))}
                        className="bg-secondary border-border text-xs min-h-[3.5rem] whitespace-pre-wrap resize-y leading-snug w-full"
                      />
                      {(l.device_color || l.laser_module_power || matchPhDevice(l)) && (() => {
                        const dev = matchPhDevice(l);
                        const img = l.product_image_url || l.image_url || dev?.url || null;
                        const phId = l.ph_product_id || dev?.id || null;
                        return (
                          <div className="mt-2 rounded-md border border-border bg-secondary/40 px-2 py-1.5">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                              {img ? (
                                <img src={img} alt={l.name} loading="lazy"
                                  className="h-16 w-full sm:w-20 rounded bg-background object-contain" />
                              ) : (
                                <div className="h-16 w-full sm:w-20 rounded border border-dashed border-amber-500/60 bg-background flex items-center justify-center text-[10px] text-amber-500 text-center px-1">
                                  kein Bild
                                </div>
                              )}
                              <div className="flex-1 min-w-0">
                                {deviceConfigLines(l).length > 0 ? (
                                  <div className="text-[11px] leading-tight text-foreground">
                                    {deviceConfigLines(l).map(t => <div key={t}>{t}</div>)}
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-amber-500">Gerätekonfiguration fehlt</span>
                                )}
                                {!img && (
                                  <div className="text-[11px] text-amber-500 mt-1">
                                    Für dieses Gerät ist im Product Hub noch kein Angebotsbild hinterlegt.
                                    {phId && (
                                      <a href={`/product-hub/geraete/${phId}`} target="_blank" rel="noreferrer" className="ml-1 underline">
                                        Produktbild im Product Hub hinterlegen
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>
                              <Button variant="outline" size="sm" className="h-6 px-2 text-[11px] sm:ml-auto self-start"
                                onClick={() => openLineConfig(l)}>
                                <Pencil className="w-3 h-3 mr-1" /> Konfiguration
                              </Button>
                            </div>
                          </div>
                        );
                      })()}

                    </td>

                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
      </div>
      </div>
      )}

      

      {(/* Abschnitt 4 */ true) && (
      <>
      {/* Zahlungsberechnung */}
      <div className="rounded-xl border border-border bg-card card-glow p-4 space-y-3">

        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-foreground">Zahlungsberechnung</h3>
          <Select value={payType} onValueChange={(v: any) => { setPayType(v); if (v === 'Alix Smart Impulse' && payTerm > 36) setPayTerm(36); if (v === 'Miete' && ![12,24,36].includes(payTerm)) setPayTerm(24); }}>
            <SelectTrigger className="w-48 bg-secondary border-border"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Direktkauf">Direktkauf</SelectItem>
              <SelectItem value="Ratenzahlung">Ratenzahlung</SelectItem>
              <SelectItem value="Leasing">Leasing</SelectItem>
              <SelectItem value="Mietkauf">Mietkauf</SelectItem>
              <SelectItem value="Miete">Miete</SelectItem>
              <SelectItem value="Alix Flex">Alix Flex</SelectItem>
              <SelectItem value="Alix Smart Impulse">Alix Smart Impulse</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Gesamtbetrag (€)</Label>
            <Input
              type="number" min={0} step="0.01"
              value={payPrice}
              onChange={e => setPayPrice(e.target.value)}
              placeholder={totals.gross.toFixed(2)}
              className="bg-secondary border-border"
            />
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => setPayPrice(totals.gross.toFixed(2))}>
              aus Gesamt übernehmen
            </button>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">{payType === 'Miete' ? 'Kaution (€)' : 'Anzahlung (€)'}</Label>
            <Input
              type="number" min={0} step="0.01"
              value={payDown}
              onChange={e => setPayDown(e.target.value)}
              placeholder="0,00"
              className="bg-secondary border-border"
            />
          </div>
          {discountApplies && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Rabatt</Label>
              <div className="flex gap-2">
                <Input
                  type="number" min={0} step="0.01"
                  value={payDiscount}
                  onChange={e => setPayDiscount(e.target.value)}
                  placeholder="0,00"
                  className="bg-secondary border-border"
                />
                <Select value={payDiscountMode} onValueChange={(v: any) => setPayDiscountMode(v)}>
                  <SelectTrigger className="w-20 bg-secondary border-border"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="eur">€</SelectItem>
                    <SelectItem value="pct">%</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {activeDiscount > 0 && (
                <div className="text-xs text-emerald-400">Rabatt: -{fmtMoney(activeDiscount)}</div>
              )}
            </div>
          )}
          {payType !== 'Direktkauf' && (

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Laufzeit (Monate)</Label>
              <Select value={String(payTerm)} onValueChange={v => setPayTerm(Number(v))}>
                <SelectTrigger className="bg-secondary border-border"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(payType === 'Alix Smart Impulse' || payType === 'Miete' ? [12, 24, 36] : [12, 24, 36, 48, 60, 72]).map(t => (
                    <SelectItem key={t} value={String(t)}>{t} Monate</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {payType === 'Miete' ? (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Monatliche Miete (€)</Label>
              <Input
                type="number" min={0} step="0.01"
                value={payRate}
                onChange={e => setPayRate(e.target.value)}
                placeholder="0,00"
                className="bg-secondary border-border"
              />
            </div>
          ) : (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Basis (€)</Label>
              <div className="h-10 px-3 flex items-center rounded-md bg-secondary/50 border border-border text-foreground font-medium">
                {fmtMoney(Math.max(0, (parseFloat(payPrice) || 0) - (parseFloat(payDown) || 0) - activeDiscount))}

              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end pt-2 border-t border-border">
          <div className="text-right">
            {payType === 'Direktkauf' ? (
              <>
                <div className="text-xs text-muted-foreground">Zu zahlen ({payType})</div>
                <div className="text-2xl font-bold text-primary">
                  {fmtMoney(Math.max(0, (parseFloat(payPrice) || 0) - (parseFloat(payDown) || 0) - activeDiscount))}
                </div>
                {activeDiscount > 0 && (
                  <div className="text-xs text-emerald-400">abzüglich Rabatt {fmtMoney(activeDiscount)}</div>
                )}
                <div className="text-xs text-muted-foreground mt-1">Einmalzahlung</div>

              </>
            ) : payType === 'Miete' ? (
              <>
                <div className="text-xs text-muted-foreground">Monatliche Miete</div>
                <div className="text-2xl font-bold text-primary">
                  {fmtMoney(parseFloat(payRate) || 0)}
                </div>
                <div className="text-xs text-muted-foreground mt-1">über {payTerm} Monate + Kaution {fmtMoney(parseFloat(payDown) || 0)}</div>
                <div className="mt-3 pt-3 border-t border-border">
                  <div className="text-xs text-muted-foreground">Restwert der Maschine</div>
                  <div className="text-lg font-semibold text-foreground">
                    {fmtMoney(Math.max(0, (parseFloat(payPrice) || 0) - (parseFloat(payDown) || 0) - ((parseFloat(payRate) || 0) * payTerm)))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="text-xs text-muted-foreground">Monatliche Rate ({payType})</div>
                <div className="text-2xl font-bold text-primary">
                  {(() => {
                    const base = Math.max(0, (parseFloat(payPrice) || 0) - (parseFloat(payDown) || 0) - activeDiscount);
                    const rate = payTerm > 0 ? base / payTerm : 0;
                    return fmtMoney(rate);
                  })()}
                </div>
                {activeDiscount > 0 && (
                  <div className="text-xs text-emerald-400">abzüglich Rabatt {fmtMoney(activeDiscount)}</div>
                )}
                <div className="text-xs text-muted-foreground mt-1">über {payTerm} Monate</div>
              </>
            )}
          </div>
        </div>
      </div>



        <div className="flex flex-wrap items-center gap-3 py-3 border-y border-border">
          {demoOrder && selectedCustomer ? <>
            <InstallmentPlanDialog key={`raten-${JSON.stringify(demoOrder)}`} order={demoOrder} demo />
            <MietkaufDialog key={`mietkauf-${JSON.stringify(demoOrder)}`} order={demoOrder} demo />
          </> : <>
            <Button type="button" variant="outline" disabled><FileDown className="mr-2 h-4 w-4" />Ratenplan-Vorschau</Button>
            <Button type="button" variant="outline" disabled><FileDown className="mr-2 h-4 w-4" />Mietkauf-Vorschau</Button>
          </>}
        </div>

        <div className="rounded-xl border border-border bg-card card-glow p-4 flex flex-col items-end gap-1 text-sm">
          {activeDiscount > 0 && (
            <>
              <div className="flex gap-8 text-sm"><span className="text-muted-foreground">Zwischensumme:</span><span className="w-32 text-right text-foreground">{fmtMoney(totals.gross)}</span></div>
              <div className="flex gap-8 text-sm text-emerald-400"><span>Rabatt:</span><span className="w-32 text-right">-{fmtMoney(activeDiscount)}</span></div>
            </>
          )}
          <div className="flex gap-8 text-base"><span className="font-semibold text-foreground">Gesamt:</span><span className="font-bold text-primary w-32 text-right">{fmtMoney(Math.max(0, totals.gross - activeDiscount))}</span></div>
        </div>



      {/* Notes */}
      <div className="rounded-xl border border-border bg-card card-glow p-4 space-y-3">
        <Label>Anmerkungen / Bedingungen</Label>
        <Textarea
          value={notes}
          onChange={e => setNotes(e.target.value)}
          placeholder="z. B. Lieferzeit, Zahlungsbedingungen..."
          rows={4}
          className="bg-secondary border-border"
        />
        <label className="flex items-start gap-3 pt-2 cursor-pointer select-none">
          <Checkbox
            checked={includeAppendix}
            onCheckedChange={(v) => setIncludeAppendix(v === true)}
            className="mt-0.5"
          />
          <span className="text-sm">
            <span className="font-medium text-foreground">Anhang „Alix Smart KI Erfolgspaket" am Ende des PDFs anfügen</span>
            <span className="block text-xs text-muted-foreground">Leistungsübersicht, Vorteile sowie Bonitäts- und Identitätshinweis</span>
          </span>
        </label>
      </div>


      {selectedCustomer && (
        <>
          <TenantConfirm sources={[(selectedCustomer as any).source_system]} checked={tenantConfirmed} onCheckedChange={setTenantConfirmed} what="dieser Vorgang (Angebot und daraus entstehender Auftrag)" id="offer-tenant-confirm" />
          {selectedCustomer.source_system === 'zoho_eu_2' && !sofortMode && <AustriaOfferTransfer disabled={newCustomerSaving || confirming || creatingSignLink || saveInFlight.current} onPrepare={() => {
            setNewCustomer(germanCustomerDraft(selectedCustomer));
            setAustriaTransfer({ id: selectedCustomer.id, shipping_address: selectedCustomer.shipping_address });
            setTransferConfirmed(false);
            setNewCustomerOpen(true);
            setStep(1);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }} />}
        </>
      )}

      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:justify-end gap-3 pt-2 [&>button]:w-full sm:[&>button]:w-auto [&>button]:min-h-[48px]">
        {sofortMode ? (
          <>
            <Button
              variant="outline"
              className="gap-2 border-border"
              onClick={() => navigate('/auftraege')}
            >
              <X className="w-4 h-4" />
              Abbrechen
            </Button>
            <Button
              onClick={confirmAsOrder}
              disabled={confirming}
              className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white border-0"
              title="Sofortauftrag anlegen (ohne Angebotsphase)"
            >
              {confirming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
              Sofortauftrag anlegen
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              className="gap-2 border-border"
              onClick={() => { saveOffer(); }}
              disabled={isLockedForEdit}
              title={isLockedForEdit ? 'Gesperrt – benötigt Freigabe von Admin/Super Admin' : undefined}
            >
              <Save className="w-4 h-4" />
              Speichern
            </Button>
            <Button
              variant="outline"
              className="gap-2 border-border"
              onClick={async () => { if (await saveOffer()) navigate(offersReturn); }}
              disabled={isLockedForEdit}
              title={isLockedForEdit ? 'Gesperrt – benötigt Freigabe von Admin/Super Admin' : undefined}
            >
              <Save className="w-4 h-4" />
              Speichern + Schließen
            </Button>
            <Button
              variant="outline"
              className="gap-2 border-border"
              onClick={sendByEmail}
              disabled={isLockedForEdit}
            >
              <Inbox className="w-4 h-4" />
              Per E-Mail versenden
            </Button>

            <Button
              className="gap-2 bg-green-600 hover:bg-green-700 text-white border-0"
              onClick={() => sendForSignature(true)}
              disabled={isLockedForEdit || creatingSignLink}
            >
              <Pencil className="w-4 h-4" />
              Mit Alix Sign zur Unterschrift senden
            </Button>
            <Button
              variant="outline"
              className="gap-2 border-border"
              onClick={() => sendForSignature(false)}
              disabled={isLockedForEdit || creatingSignLink}
              title="ALIX SIGN erstellen, ohne eine E-Mail zu versenden"
            >
              {creatingSignLink ? <Loader2 className="w-4 h-4 animate-spin" /> : <Pencil className="w-4 h-4" />}
              ALIX SIGN OeMail
            </Button>
            {isSuperAdmin && (
              <Button
                onClick={confirmAsOrder}
                disabled={confirming}
                className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white border-0"
                title="Nur Super Admin: Angebot anerkennen und in einen Auftrag wandeln"
              >
                {confirming ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Selbst bestätigen & in Auftrag wandeln
              </Button>
            )}
            <Button
              onClick={generatePDF}
              className="gold-gradient text-primary-foreground gap-2"
              disabled={isLockedForEdit}
              title={isLockedForEdit ? 'Gesperrt – benötigt Freigabe von Admin/Super Admin' : undefined}
            >
              <FileDown className="w-4 h-4" />
              Als PDF speichern
            </Button>
          </>
        )}
      </div>




      {!sofortMode && signLink && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-4">
          <Label htmlFor="alix-sign-link">ALIX SIGN Link</Label>
          <Input id="alix-sign-link" value={signLink} readOnly className="min-w-0 flex-1" />
          <Button variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(signLink); toast.success('Link kopiert.'); }
            catch { toast.error('Bitte den angezeigten Link manuell kopieren.'); }
          }}>Link kopieren</Button>
        </div>
      )}

      {!sofortMode && (
      <>
      {/* Live-PDF-Vorschau */}

      <div className="mt-6 rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between px-4 py-2 border-b border-border">
          <div className="flex items-center gap-2 text-sm font-medium">
            <FileDown className="w-4 h-4 text-primary" />
            Live-Vorschau (PDF)
            {previewLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={refreshPreview} disabled={previewLoading}>
              Aktualisieren
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPreviewOpen((o) => !o)}>
              {previewOpen ? 'Ausblenden' : 'Einblenden'}
            </Button>
          </div>
        </div>
        {previewOpen && (
          <div className="bg-muted/30">
            {previewUrl ? (
              <iframe
                title="Angebot Vorschau"
                src={previewUrl}
                className="w-full"
                style={{ height: '80vh', border: 0 }}
              />
            ) : (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Wähle einen Kunden und mindestens eine Position, dann erscheint hier die Live-Vorschau.
              </div>
            )}
          </div>
        )}
      </div>

      </>
      )}
      </>
      )}
    </div>


  );
}

