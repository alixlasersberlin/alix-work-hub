import { useEffect, useState } from 'react';
import { Gavel, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from '@/hooks/use-toast';
import { HANDOVER_LABEL, validateHandover, type HandoverInfo } from '@/lib/finance/handover';

export type HandoverTarget = HandoverInfo & {
  id: string;
  source: 'invoice' | 'recurring' | 'unpaid';
  invoice_number: string | null;
};

type Props = {
  rows: HandoverTarget[] | null;
  onClose: () => void;
  onSaved: (ids: string[], patch: Required<HandoverInfo>) => void;
};

const today = () => new Date().toISOString().slice(0, 10);

/** Feldgruppe "Forderung abgegeben" für eine oder mehrere Rechnungen setzen bzw. entfernen. */
export function InvoiceHandoverDialog({ rows, onClose, onSaved }: Props) {
  const [to, setTo] = useState('');
  const [date, setDate] = useState(today());
  const [partner, setPartner] = useState('');
  const [fileNumber, setFileNumber] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!rows || rows.length === 0) return;
    const first = rows.length === 1 ? rows[0] : null;
    setTo(first?.handed_over_to ?? '');
    setDate(first?.handed_over_at ?? today());
    setPartner(first?.handed_over_partner ?? '');
    setFileNumber(first?.handed_over_file_number ?? '');
  }, [rows]);

  const count = rows?.length ?? 0;
  const problem = validateHandover(to || null, date || null);

  const save = async () => {
    if (!rows || rows.length === 0 || problem) return;
    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc('finance_set_invoice_handover', {
        p_items: rows.map((r) => ({ source: r.source, id: r.id })),
        p_to: to || null,
        p_date: to ? date : null,
        p_partner: to ? partner : null,
        p_file_number: to ? fileNumber : null,
      });
      if (error) throw error;
      onSaved(rows.map((r) => r.id), {
        handed_over_to: to || null,
        handed_over_at: to ? date : null,
        handed_over_partner: to ? (partner.trim() || null) : null,
        handed_over_file_number: to ? (fileNumber.trim() || null) : null,
      });
      toast({
        title: to ? 'Forderung als abgegeben gekennzeichnet' : 'Abgabe entfernt',
        description: to
          ? `${count} Rechnung(en) werden nicht mehr gemahnt.`
          : `${count} Rechnung(en) laufen wieder normal im Mahnwesen.`,
      });
      onClose();
    } catch (e: any) {
      toast({ title: 'Speichern fehlgeschlagen', description: e?.message ?? 'Unbekannter Fehler', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={count > 0} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gavel className="w-4 h-4 text-primary" />
            Forderung abgegeben
          </DialogTitle>
          <DialogDescription>
            {count === 1 ? `Rechnung ${rows?.[0]?.invoice_number ?? ''}` : `${count} markierte Rechnungen`} –
            abgegebene Rechnungen werden nicht mehr gemahnt. Andere Rechnungen des Kunden bleiben unberührt.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="ho-to">Abgegeben an</Label>
            <select
              id="ho-to"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="mt-1 w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Nicht abgegeben</option>
              {Object.entries(HANDOVER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          {to && (
            <>
              <div>
                <Label htmlFor="ho-date">Abgabedatum</Label>
                <Input id="ho-date" type="date" className="mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="ho-partner">Partner / Kanzlei</Label>
                <Input id="ho-partner" className="mt-1" placeholder="z. B. Coface" maxLength={200} value={partner} onChange={(e) => setPartner(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="ho-file">Aktenzeichen des Partners (optional)</Label>
                <Input id="ho-file" className="mt-1" maxLength={200} value={fileNumber} onChange={(e) => setFileNumber(e.target.value)} />
              </div>
            </>
          )}
          {problem && <p className="text-xs text-destructive">{problem}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Abbrechen</Button>
          <Button onClick={save} disabled={saving || !!problem} className="gold-gradient text-primary-foreground">
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}Speichern
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
