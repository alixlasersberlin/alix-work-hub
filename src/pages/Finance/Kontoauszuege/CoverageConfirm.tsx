import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { listBankAccounts } from '@/lib/bank/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { canConfirmCoverage } from '../../../../supabase/functions/bank-single-review/rules';

/** Documented confirmation that one bank account is completely reconciled for a period. Exactly Super Admin:
 *  useAuth().hasRole treats Admin as Super Admin, so the assigned role list is checked; the server checks it again. */
export default function CoverageConfirm() {
  const { roles } = useAuth();
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [evidence, setEvidence] = useState(''); const [note, setNote] = useState(''); const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState('');
  const allowed = roles.includes('Super Admin');
  const accounts = useQuery({ queryKey: ['bank', 'accounts', 'coverage'], queryFn: () => listBankAccounts(), enabled: allowed && open });
  const mutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('bank-single-review', { body: { action: 'confirmCoverage', accountId, from, to, evidence, note } });
      if (data?.error) throw new Error(data.error);
      if (error) {
        // The refusal text (gap, statement in review, period) arrives in the error response body.
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error(body?.error ?? 'Bestätigung nicht erreichbar. Es wurde nichts geändert.');
      }
      return data as { state?: string; covered_to?: string };
    },
    onSuccess: (data) => {
      setOpen(false);
      toast.success(data?.state === 'already_confirmed'
        ? `Dieser Zeitraum war bereits bestätigt (bis ${data.covered_to}). Nichts geändert.`
        : 'Kontoabdeckung bestätigt und protokolliert. Es wurde nichts gebucht oder versendet.');
    },
    onError: (e: Error) => setProblem(e.message),
  });
  if (!allowed) return null;
  const ready = !!accountId && sure && canConfirmCoverage({ from, to, evidence, note });
  const reset = () => { setAccountId(''); setFrom(''); setTo(''); setEvidence(''); setNote(''); setSure(false); setProblem(''); };
  return <>
    <Button variant="outline" onClick={() => { reset(); setOpen(true); }}>Kontoabdeckung bestätigen</Button>
    <Dialog open={open} onOpenChange={(o) => { if (!o && !mutation.isPending) setOpen(false); }}><DialogContent>
      <DialogHeader><DialogTitle>Kontoabdeckung bestätigen</DialogTitle>
        <DialogDescription>Nur Super Admin. Sie bestätigen, dass für dieses Konto im genannten Zeitraum alle Bankzeilen lückenlos vorliegen und mit dem Originalauszug abgeglichen sind. Die Bestätigung wird protokolliert und ist eine Voraussetzung dafür, dass die Sperre für Mahnungen entfallen kann. Sie bucht nichts, versendet nichts und gibt keinen Auszug frei.</DialogDescription></DialogHeader>
      <Label htmlFor="coverage-account">Bankkonto</Label>
      <select id="coverage-account" value={accountId} onChange={(e) => { setAccountId(e.target.value); setProblem(''); }} disabled={mutation.isPending || accounts.isPending} className="rounded-md border bg-background p-2 text-sm">
        <option value="">{accounts.isPending ? 'Konten werden geladen …' : 'Bitte Konto wählen'}</option>
        {(accounts.data ?? []).map((a) => <option key={a.id} value={a.id}>{[a.bank_name, a.account_name, a.iban].filter(Boolean).join(' · ')}</option>)}
      </select>
      {accounts.isError && <p role="alert" className="text-sm text-destructive">Bankkonten konnten nicht geladen werden.</p>}
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="coverage-from">Von</Label><Input id="coverage-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setProblem(''); }} disabled={mutation.isPending} /></div>
        <div><Label htmlFor="coverage-to">Bis</Label><Input id="coverage-to" type="date" value={to} onChange={(e) => { setTo(e.target.value); setProblem(''); }} disabled={mutation.isPending} /></div>
      </div>
      <Label htmlFor="coverage-evidence">Originalbeleg / Abgleichnachweis</Label>
      <Input id="coverage-evidence" value={evidence} maxLength={1000} onChange={(e) => setEvidence(e.target.value)} placeholder="Originalauszug, Zeitraum, Anfangs- und Endsaldo, Fundstelle" disabled={mutation.isPending} />
      <Label htmlFor="coverage-note">Begründung</Label>
      <Textarea id="coverage-note" value={note} maxLength={3000} onChange={(e) => setNote(e.target.value)} disabled={mutation.isPending} />
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} disabled={mutation.isPending} />Ich habe den vollständigen Originalauszug für diesen Zeitraum selbst abgeglichen und bestätige die lückenlose Abdeckung ausdrücklich.</label>
      {problem && <p role="alert" data-testid="coverage-problem" className="rounded-md border border-destructive p-2 text-sm">{problem} Es wurde nichts geändert.</p>}
      <div className="flex gap-2"><Button variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>Abbrechen</Button>
        <Button disabled={mutation.isPending || !ready} onClick={() => { setProblem(''); mutation.mutate(); }}>{mutation.isPending ? 'Wird geprüft …' : 'Abdeckung ausdrücklich bestätigen'}</Button></div>
    </DialogContent></Dialog>
  </>;
}
