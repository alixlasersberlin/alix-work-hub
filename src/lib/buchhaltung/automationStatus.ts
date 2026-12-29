import { supabase } from '@/integrations/supabase/client';

/**
 * Tatsächlicher Stand der Bank-Automatik und der Finanzsperre – nur aus Daten, die der Benutzer ohnehin lesen darf.
 * Die Sperre selbst entscheidet der Server (bank_financial_data_held, nicht für den Browser freigegeben). Hier gilt sie
 * nur als belegt, wenn eine ihrer hinreichenden Bedingungen sichtbar vorliegt: ein aktives Bankkonto mit Buchungen,
 * dessen Kontoauszug noch in Prüfung ist. Alles andere ist „nicht verifiziert“ – nie „aktiv“ und nie „frei“.
 */
export interface FinanceAutomation {
  bankAuto: 'off' | 'on' | 'unknown';
  autoAccounts: number;
  hold: 'held' | 'unknown';
  holdReason: string | null;
}
export const UNVERIFIED = 'Status nicht verifiziert';

export function deriveAutomation(
  accounts: { id: string; account_name?: string | null; automatic_booking_enabled?: boolean | null }[] | null,
  inReview: string[] | null,
  withLines: string[] | null,
): FinanceAutomation {
  const known = !!accounts?.length;
  const auto = (accounts ?? []).filter(a => a.automatic_booking_enabled === true).length;
  const held = (accounts ?? []).find(a => inReview?.includes(String(a.id)) && withLines?.includes(String(a.id)));
  return {
    bankAuto: !known ? 'unknown' : auto > 0 ? 'on' : 'off',
    autoAccounts: auto,
    hold: held ? 'held' : 'unknown',
    holdReason: held ? `Kontoauszug des Bankkontos „${held.account_name || 'ohne Namen'}“ ist noch in Prüfung` : null,
  };
}

export async function loadFinanceAutomation(): Promise<FinanceAutomation> {
  const from = (t: string) => (supabase.from as any)(t);
  const acc = await from('bank_accounts').select('id,account_name,automatic_booking_enabled').eq('active', true);
  if (acc.error || !acc.data?.length) return deriveAutomation(null, null, null);
  const ids = (acc.data as any[]).map(a => String(a.id));
  let inReview: string[] | null = null;
  let withLines: string[] | null = null;
  try {
    const imp = await from('bank_imports').select('bank_account_id').eq('status', 'pruefung_erforderlich').in('bank_account_id', ids).limit(200);
    if (!imp.error) {
      inReview = [...new Set(((imp.data ?? []) as any[]).map(i => String(i.bank_account_id)))];
      const lines = await Promise.all(inReview.map(async id => {
        const r = await from('bank_transactions').select('id', { count: 'exact', head: true }).eq('bank_account_id', id);
        return !r.error && (r.count ?? 0) > 0 ? id : null;
      }));
      withLines = lines.filter(Boolean) as string[];
    }
  } catch { inReview = null; withLines = null; }
  return deriveAutomation(acc.data, inReview, withLines);
}

/** Kurzer Status unter dem Bereichsnamen. Unbekannt heißt „nicht verifiziert“ – es wird nie eine laufende Automatik behauptet. */
export function automationLabel(kind: 'bank' | 'dunning', s: FinanceAutomation | null | undefined, loading = false): string {
  if (loading) return 'Status wird geprüft …';
  if (!s) return UNVERIFIED;
  if (kind === 'dunning') return s.hold === 'held' ? 'Versand gesperrt' : UNVERIFIED;
  if (s.bankAuto === 'off') return 'Automatik deaktiviert – manuelle Prüfung';
  if (s.bankAuto === 'on') return `Automatische Buchung auf ${s.autoAccounts} Bankkonto${s.autoAccounts === 1 ? '' : 'en'} eingeschaltet`;
  return UNVERIFIED;
}
