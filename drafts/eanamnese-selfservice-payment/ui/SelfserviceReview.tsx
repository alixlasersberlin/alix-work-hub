// NICHT EINGEBUNDEN (gesperrter Entwurfsordner): minimale Prüfliste für eAnamnese-Selbstbucher.
// Bei Aktivierung nach src/pages/ übernehmen und als geschützte Route für Admin/Super Admin anschließen (siehe TESTBRANCH_RUNBOOK.md).
// Die Seite liest und entscheidet ausschließlich über die Datenbankfunktionen ea_ss_review_list / ea_ss_review_decide:
// Lesen verlangt dort die Adminrolle, jede Entscheidung Super Admin und eine Begründung. Die Seite selbst gewährt keine Rechte.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';

type Candidate = { customer_id: string; customer_number: string | null; company: string | null; zip: string | null; city: string | null; email: string | null };
type Review = {
  id: string; status: string; kind: 'customer' | 'payment' | 'contract'; reason: string; opened_at: string; studio_id?: string; order_id?: string; period_start?: string;
  party?: { company_name: string; street: string; postal_code: string; city: string; invoice_email: string; vat_id: string | null }; paid_first_rate?: boolean;
  /** Aussteller des Falls: 'MM' = Medi Metropole GmbH (neue Verträge), 'ALIX' = Bestand. Vorschläge stammen nur aus dessen Kundenbestand. */
  issuer?: 'ALIX' | 'MM';
  candidates: Candidate[]; history: { at: string; decision: string; note?: string }[];
};
const REASONS: Record<string, string> = {
  STUDIO_CONTRACT_EXISTS: 'Studio hat bereits einen laufenden Vertrag', ISSUER_NOT_CONFIGURED: 'Aussteller in dieser Umgebung nicht eingerichtet', NUMBER_RANGE_NOT_RELEASED: 'Nummernkreis des Ausstellers fehlt',
  DUPLICATE_SUSPECTED: 'Mögliche Dublette', CUSTOMER_AMBIGUOUS: 'Mehrere Kunden passen', EMAIL_CONFLICT: 'E-Mail weicht vom Kunden ab', VAT_CONFLICT: 'USt-IdNr. weicht vom Kunden ab',
  CUSTOMER_DATA_CONFLICT: 'Firmendaten weichen ab', EMAIL_NOT_VERIFIED: 'E-Mail nicht nachgewiesen', COMPANY_NOT_VERIFIED: 'Firma nicht nachgewiesen', TAX_REVIEW_REQUIRED: 'Steuerliche Prüfung (kein Inland)',
  CUSTOMER_NONE: 'Kundennummer unbekannt', CUSTOMER_NOT_CONFIRMED: 'Vertrag ohne bestätigten Kunden', CUSTOMER_LINKED_TO_OTHER_STUDIO: 'Kunde gehört zu anderem Studio', LEGACY_CONTRACT_EXISTS: 'Wird im Monatslauf abgerechnet',
  PAYMENT_OUTCOME_UNCERTAIN: 'Zahlungsausgang unklar', COLLECTION_OUTCOME_UNCERTAIN: 'Zahlungsanforderung unklar', AMOUNT_MISMATCH: 'Betrag weicht ab', DUPLICATE_PAYMENT: 'Zweite Zahlung zum selben Monat',
  INVOICE_BALANCE_MISMATCH: 'Rechnung bereits anders ausgeglichen', REFUNDED: 'Erstattung', DISPUTED: 'Rückbelastung offen', DISPUTE_LOST: 'Rückbelastung verloren',
  PREDECESSOR_UNRESOLVED: 'Vormonat nicht bezahlt – kein Folgeeinzug', BACKLOG_REVIEW: 'Rückstau mehrerer Vertragsmonate', AUTHORIZATION_REVOKED: 'Zahlungsermächtigung widerrufen – kein automatischer Einzug, Zahlung manuell klären', ACTION_LINK_REPEATED: 'Weiterer Zahlungslink zur selben Zahlung',
};

export default function SelfserviceReview() {
  const client = useQueryClient();
  const [note, setNote] = useState<Record<string, string>>({});
  const list = useQuery({
    queryKey: ['ea-ss-reviews'],
    queryFn: async () => { const { data, error } = await supabase.rpc('ea_ss_review_list' as never, { p_status: 'open' } as never); if (error) throw error; return (data ?? []) as unknown as Review[]; },
  });
  const decide = useMutation({
    mutationFn: async (a: { id: string; decision: string; customer_id?: string }) => {
      const { error } = await supabase.rpc('ea_ss_review_decide' as never, { p_review_id: a.id, p_decision: a.decision, p_customer_id: a.customer_id ?? null, p_note: note[a.id] ?? '' } as never);
      if (error) throw error;
    },
    onSuccess: () => { toast.success('Entscheidung gespeichert'); client.invalidateQueries({ queryKey: ['ea-ss-reviews'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (list.isLoading) return <p className="p-6 text-muted-foreground">Prüfliste wird geladen …</p>;
  if (list.error) return <p className="p-6 text-destructive">Prüfliste nicht verfügbar: {(list.error as Error).message}</p>;
  const reviews = list.data ?? [];
  return (
    <div className="space-y-4 p-6">
      <h1 className="text-2xl font-semibold">eAnamnese Selbstbucher – Prüfliste</h1>
      <p className="text-sm text-muted-foreground">Entscheidungen sind Super Admin vorbehalten und werden mit Begründung protokolliert. Es wird kein Kunde überschrieben, kein Konto gesperrt und keine Zahlung ausgelöst.</p>
      {reviews.length === 0 && <p className="text-muted-foreground">Keine offenen Prüffälle.</p>}
      {reviews.map((r) => {
        const ready = (note[r.id] ?? '').trim().length >= 5 && !decide.isPending;
        return (
          <Card key={r.id}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <Badge variant="outline">{r.kind === 'customer' ? 'Kunde' : r.kind === 'contract' ? 'Vertrag' : 'Zahlung'}</Badge>
                <Badge variant="secondary">{r.issuer === 'MM' ? 'Medi Metropole GmbH' : 'Alix Lasers GmbH (Bestand)'}</Badge>
                {REASONS[r.reason] ?? r.reason}
                {r.paid_first_rate && <Badge>Erste Rate bezahlt, gehalten</Badge>}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {r.party && <p>{r.party.company_name} · {r.party.street}, {r.party.postal_code} {r.party.city} · {r.party.invoice_email}{r.party.vat_id ? ` · ${r.party.vat_id}` : ''}</p>}
              {r.kind !== 'customer' && <p>Bestellung {r.order_id}{r.period_start ? ` · Vertragsmonat ab ${r.period_start}` : ''}</p>}
              <Textarea placeholder="Begründung (Pflicht, mindestens 5 Zeichen)" value={note[r.id] ?? ''} onChange={(e) => setNote((n) => ({ ...n, [r.id]: e.target.value }))} />
              {r.kind === 'customer' ? (
                <div className="space-y-2">
                  {r.candidates.map((c) => (
                    <div key={c.customer_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                      <span>{c.company ?? '–'} · {c.zip} {c.city} · {c.email ?? 'ohne E-Mail'} · Nr. {c.customer_number ?? '–'}</span>
                      <Button size="sm" disabled={!ready} onClick={() => decide.mutate({ id: r.id, decision: 'link_existing', customer_id: c.customer_id })}>Diesem Kunden zuordnen</Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" disabled={!ready} onClick={() => decide.mutate({ id: r.id, decision: 'create_new' })}>Kein Duplikat – neuen Kunden anlegen</Button>
                    <Button size="sm" variant="destructive" disabled={!ready} onClick={() => decide.mutate({ id: r.id, decision: 'reject' })}>Ablehnen</Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!ready} onClick={() => decide.mutate({ id: r.id, decision: 'close' })}>Abgestimmt – Fall schließen</Button>
                  {r.reason === 'COLLECTION_OUTCOME_UNCERTAIN' && (
                    <Button size="sm" variant="secondary" disabled={!ready} onClick={() => decide.mutate({ id: r.id, decision: 'retry_collection' })}>Kein Einzug entstanden – Anforderung erneut senden</Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
