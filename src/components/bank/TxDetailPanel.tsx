import { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { CheckCircle2, Undo2, PauseCircle, XCircle, Pencil } from 'lucide-react';
import { getAllocations, getMatches, getTxAudit, setTxStatus, bookTransaction, reverseTransaction } from '@/lib/bank/api';
import { clearSuggestionCache, freshSuggestions, needsFreshSuggestions } from '@/lib/bank/matching';
import { loadPaymentScope, reviewStoredMatches, incomingProblem, provenStatus, REVIEW_LABEL } from '@/lib/bank/paymentScope';
import BankStatusBadge from './BankStatusBadge';
import ManualMatchDialog from './ManualMatchDialog';
import ReturnDebitDialog from './ReturnDebitDialog';
import { useAuth } from '@/hooks/useAuth';

const fmt = (n: number, cur = 'EUR') => new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(n || 0);

export function TxDetailPanel({
  tx, region, onClose, onChanged,
}: { tx: any | null; region: 'EU' | 'CH'; onClose: () => void; onChanged: () => void }) {
  const { hasRole } = useAuth();
  const isSuperAdmin = hasRole('Super Admin');
  const [matches, setMatches] = useState<any[]>([]);
  const [allocs, setAllocs] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [manual, setManual] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  // 'live' = aus dem aktuellen Rechnungsstand, 'stored' = Stand vom Import
  const [suggest, setSuggest] = useState<'loading' | 'live' | 'stored' | 'failed'>('stored');
  // Grund, warum diese Bankbuchung keine Kundenzahlung sein kann (Ausgang, Rücklastschrift, Gesellschaft unklar)
  const [blocked, setBlocked] = useState<string | null>(null);
  const [hidden, setHidden] = useState(0);

  useEffect(() => {
    if (!tx) return;
    let stale = false;
    const fresh = needsFreshSuggestions(tx);
    setMatches([]); setHidden(0);
    setBlocked(incomingProblem(tx));
    setSuggest(fresh ? 'loading' : 'stored');
    (async () => {
      const [m, a, l] = await Promise.all([getMatches(tx.id), getAllocations(tx.id), getTxAudit(tx.id)]);
      if (stale) return;
      setAllocs(a); setAudit(l);
      // Gespeicherte Vorschläge bleiben in der Datenbank erhalten, werden aber nur angeboten, wenn Richtung und
      // Gesellschaft frisch belegt sind. Ohne diese Prüfung (auch bei Lesefehler) ist kein Vorschlag buchbar.
      let scope: Awaited<ReturnType<typeof loadPaymentScope>>;
      try { scope = await loadPaymentScope(tx.id); }
      catch {
        if (stale) return;
        setBlocked('Richtung und Gesellschaft konnten nicht geprüft werden – Einzelprüfung.');
        setHidden(m.length); setSuggest('failed');
        return;
      }
      if (stale) return;
      setBlocked(scope.problem);
      const done = ['verbucht', 'ignoriert'].includes(String(scope.tx.status ?? tx.status));
      if (scope.problem && !done) { setHidden(m.length); setSuggest('stored'); return; }
      const stored = async () => {
        const checked = await reviewStoredMatches(scope, m).catch(() => m.map(x => ({ ...x, review: 'Gesellschaft konnte nicht geprüft werden – Einzelprüfung.' })));
        if (!stale) setMatches(checked);
      };
      if (!fresh || done) { await stored(); return; }
      // Noch offene Buchung: Vorschläge neu berechnen, damit später angelegte Belege erscheinen.
      try {
        const live = await freshSuggestions(tx, region, scope);
        if (stale) return;
        setMatches(live); setSuggest('live');
      } catch {
        if (stale) return;
        await stored(); if (!stale) setSuggest('failed');
      }
    })();
    return () => { stale = true; };
  }, [tx?.id, tx?.status, region]);

  const act = async (fn: () => Promise<any>, msg: string) => {
    try { await fn(); clearSuggestionCache(); toast.success(msg); onChanged(); onClose(); }
    catch (e: any) { toast.error(e.message); }
  };

  const best = matches[0];
  const head = tx ? provenStatus(tx, { loading: suggest === 'loading', failed: suggest === 'failed', blocked, matches }) : null;

  return (
    <>
      <Sheet open={!!tx} onOpenChange={o => { if (!o) onClose(); }}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
          {tx && (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2">
                  {fmt(Number(tx.amount), tx.currency)}
                  <BankStatusBadge status={head!.status} score={head!.score} note={head!.note} />
                </SheetTitle>
              </SheetHeader>

              <div className="mt-4 space-y-4 text-sm">
                <section className="space-y-1">
                  <h4 className="font-semibold text-xs uppercase text-muted-foreground">Originaldaten der Bank</h4>
                  <Row l="Buchungsdatum" v={tx.booking_date} />
                  <Row l="Wertstellung" v={tx.value_date} />
                  <Row l="Richtung" v={tx.transaction_type === 'eingang' ? 'Zahlungseingang' : 'Zahlungsausgang'} />
                  <Row l="Kundenname (Auftraggeber / Empfänger)" v={tx.sender_receiver_name} />
                  <Row l="IBAN" v={tx.sender_receiver_iban} />
                  <Row l="BIC" v={tx.bic} />
                  <Row l="Buchungstext" v={tx.booking_text} />
                  <Row l="Verwendungszweck" v={tx.purpose} />
                  <Row l="Bankreferenz" v={tx.bank_reference} />
                  <Row l="End-to-End" v={tx.end_to_end_reference} />
                  <Row l="Mandatsreferenz" v={tx.mandate_reference} />
                  {tx.is_duplicate && <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/30">Mögliche Dublette</Badge>}
                  {tx.is_return_debit && <Badge className="bg-red-500/15 text-red-500 border-red-500/30">Rücklastschrift erkannt</Badge>}
                </section>

                <section className="space-y-2">
                  <h4 className="font-semibold text-xs uppercase text-muted-foreground">Vorgeschlagene Zuordnungen</h4>
                  {suggest === 'loading' && <p className="text-muted-foreground text-xs">Vorschläge werden aus den aktuell offenen Rechnungen neu berechnet …</p>}
                  {suggest === 'live' && <p className="text-muted-foreground text-xs">Neu berechnet aus den aktuell offenen Rechnungen.</p>}
                  {suggest === 'failed' && <p className="text-amber-500 text-xs">Neuberechnung nicht möglich – angezeigt wird der Stand vom Import. Später angelegte Belege können fehlen.</p>}
                  {blocked && tx.status !== 'verbucht' && (
                    <p role="status" data-testid="payment-blocked" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                      <strong>{REVIEW_LABEL}:</strong> {blocked}
                      {hidden > 0 && ` ${hidden} beim Import gespeicherte(r) Vorschlag/Vorschläge werden nicht angeboten; sie bleiben unverändert im Protokoll.`}
                    </p>
                  )}
                  {!blocked && head?.status === 'einzelpruefung' && head.note && suggest !== 'loading' && (
                    <p role="status" data-testid="stale-match" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                      <strong>{REVIEW_LABEL}:</strong> {head.note}
                    </p>
                  )}
                  {suggest !== 'loading' && !matches.length && !hidden && <p className="text-muted-foreground text-xs">Keine automatischen Treffer.</p>}
                  {matches.map(m => (
                    <div key={m.id} className="rounded-md border border-border p-2">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          {m.invoice_number ?? '–'}
                          {m.order_id && !m.invoice_id && <Badge variant="outline" className="ml-1 text-[9px]">Auftrag</Badge>}
                        </span>
                        {suggest === 'live'
                          ? <Badge variant="outline">{m.matching_score} % Übereinstimmung</Badge>
                          : <Badge variant="outline" title="Wert vom Import – keine aktuelle Übereinstimmung">Stand Import: {m.matching_score} %</Badge>}
                      </div>
                      <ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground">
                        {(m.matching_reasons ?? []).map((r: string, i: number) => <li key={i}>{r}</li>)}
                      </ul>
                      {m.review && <p className="mt-1 text-xs text-amber-500"><strong>{REVIEW_LABEL}:</strong> {m.review}</p>}
                      {tx.status !== 'verbucht' && !m.review && !blocked && (
                        <Button size="sm" className="mt-2" variant="outline"
                          onClick={() => act(() => bookTransaction(tx, [{
                            invoice_id: m.invoice_id ?? null, order_id: m.order_id ?? null,
                            invoice_number: m.invoice_number,
                            customer_id: m.customer_id,
                            allocation_type: (!m.invoice_id && m.order_id) ? 'anzahlung' : 'rechnung',
                            allocated_amount: Number(tx.amount),
                          }]), 'Zahlung verbucht')}>
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                          {(!m.invoice_id && m.order_id) ? 'Auf diesen Auftrag verbuchen' : 'Diese Rechnung verbuchen'}
                        </Button>
                      )}
                    </div>
                  ))}
                </section>

                {!!allocs.length && (
                  <section className="space-y-1">
                    <h4 className="font-semibold text-xs uppercase text-muted-foreground">Verbuchte Zuordnungen</h4>
                    {allocs.map(a => (
                      <div key={a.id} className="flex justify-between text-xs border-b border-border py-1">
                        <span>{a.invoice_number ?? a.allocation_type}</span>
                        <span>{fmt(Number(a.allocated_amount), a.currency)}</span>
                      </div>
                    ))}
                  </section>
                )}

                <section className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" className="border-red-500/40 text-red-500 hover:text-red-500"
                    onClick={() => setReturnOpen(true)}>
                    <Undo2 className="w-3.5 h-3.5 mr-1" />Als Rücklastschrift bearbeiten
                  </Button>
                  {tx.status !== 'verbucht' && (
                    <>
                      <Button size="sm" onClick={() => setManual(true)}><Pencil className="w-3.5 h-3.5 mr-1" />Manuell zuordnen</Button>
                      <Button size="sm" variant="outline" onClick={() => act(() => setTxStatus(tx.id, 'zurueckgestellt'), 'Zurückgestellt')}>
                        <PauseCircle className="w-3.5 h-3.5 mr-1" />Zurückstellen
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => act(() => setTxStatus(tx.id, 'ignoriert'), 'Ignoriert')}>
                        <XCircle className="w-3.5 h-3.5 mr-1" />Ignorieren
                      </Button>
                    </>
                  )}
                  {tx.status === 'verbucht' && isSuperAdmin && (
                    <Button size="sm" variant="destructive"
                      onClick={() => act(() => reverseTransaction(tx, 'Storno durch Super Admin'), 'Storniert (Gegenbuchung erstellt)')}>
                      <Undo2 className="w-3.5 h-3.5 mr-1" />Verbuchung stornieren
                    </Button>
                  )}
                </section>

                <section className="space-y-1">
                  <h4 className="font-semibold text-xs uppercase text-muted-foreground">Buchungshistorie</h4>
                  {!audit.length && <p className="text-xs text-muted-foreground">Keine Einträge.</p>}
                  {audit.map(a => (
                    <div key={a.id} className="text-xs border-b border-border py-1">
                      <span className="font-medium">{a.action}</span> · {new Date(a.created_at).toLocaleString('de-DE')} · {a.user_email ?? '–'}
                    </div>
                  ))}
                </section>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      {tx && <ManualMatchDialog tx={tx} region={region} open={manual} onOpenChange={setManual} onBooked={() => { clearSuggestionCache(); onChanged(); onClose(); }} />}
      {tx && returnOpen && (
        <ReturnDebitDialog tx={tx} region={region} open={returnOpen} onOpenChange={setReturnOpen}
          onChanged={() => { onChanged(); onClose(); }} />
      )}
    </>
  );
}

function Row({ l, v }: { l: string; v: any }) {
  return (
    <div className="flex gap-2">
      <span className="text-muted-foreground min-w-40 shrink-0">{l}</span>
      <span className="break-all">{v || '–'}</span>
    </div>
  );
}

export default TxDetailPanel;
