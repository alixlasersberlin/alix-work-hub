import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { loCall } from '@/lib/last-offer/api';
import { fmtDate, fmtMoney } from '@/lib/last-offer/rules';

interface AtCase {
  id: string; original_offer_number: string; at_customer_name: string | null; de_customer_id: string | null; de_customer_name: string | null;
  authorized_entity: string | null; authorization_evidence: string | null; tax_rule: string | null; tax_rate: number | null; tax_confirmed_by: string | null;
  tax_evidence: string | null; case_evidence: string | null; note: string | null; status: 'draft' | 'confirmed' | 'cancelled'; confirmed_at: string | null; cancel_reason: string | null; missing: string[];
}
interface Overview { confirm_phrase: string; open_offers: { id: string; number: string; date: string | null; customer: string | null; gross: number }[]; cases: AtCase[] }
const STATUS = { draft: 'Entwurf', confirmed: 'Fall bestätigt', cancelled: 'Zurückgezogen' } as const;
const TEXT_FIELDS = [
  ['authorized_entity', 'Übernehmende deutsche Gesellschaft', 'Firmenname laut Register', false],
  ['authorization_evidence', 'Nachweis der rechtlichen Berechtigung', 'z. B. Schreiben des Insolvenzverwalters vom …, Ablageort', true],
  ['tax_rule', 'Bestätigte Steuerregel für den deutschen Neuvorgang', 'Wortlaut der Bestätigung – nichts wird vorbelegt', true],
  ['tax_confirmed_by', 'Steuerregel bestätigt durch', 'Name und Funktion, z. B. Steuerberatung', false],
  ['tax_evidence', 'Nachweis der Steuerbestätigung', 'Datum und Ablageort der Bestätigung', true],
  ['case_evidence', 'Nachweis der Bestätigung für diesen Fall', 'Wer hat diesen einzelnen Fall wann freigegeben, Ablageort', true],
  ['note', 'Notiz (optional)', '', true],
] as const;

/** Alix Austria: gesonderter Übernahmefall je Angebot. Sammelt nur Angaben und Nachweise; Originale, Kunden und die Austria-Sperre bleiben unverändert. */
export function AtTakeover() {
  const q = useQuery({ queryKey: ['lo-at'], queryFn: () => loCall<Overview>('at_overview') });
  const [offerId, setOfferId] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string; contact: string | null }[]>([]);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); await q.refetch(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const edit = (c: AtCase) => {
    setOpenId(c.id); setPhrase(''); setHits([]); setSearch('');
    setForm(Object.fromEntries([...TEXT_FIELDS.map(([k]) => [k, (c as any)[k] ?? '']), ['tax_rate', c.tax_rate === null ? '' : String(c.tax_rate).replace('.', ',')]]));
  };
  const save = (c: AtCase) => {
    const rate = form.tax_rate?.trim() ? Number(form.tax_rate.replace(',', '.')) : null;
    if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100)) { toast.error('Steuersatz bitte als Zahl zwischen 0 und 100 angeben'); return; }
    return run(() => loCall('at_case_save', { id: c.id, ...Object.fromEntries(TEXT_FIELDS.map(([k]) => [k, form[k]?.trim() || null])), tax_rate: rate }), 'Entwurf gespeichert.');
  };
  const find = async () => {
    try { setHits((await loCall<{ customers: typeof hits }>('at_customer_search', { q: search })).customers); } catch (e: any) { toast.error(e.message); }
  };

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Lädt …</p>;
  if (q.isError || !q.data) return <p className="text-sm text-destructive">Übernahmefälle konnten nicht geladen werden.</p>;
  const { open_offers, cases, confirm_phrase } = q.data;
  const taken = new Set(cases.filter((c) => c.status !== 'cancelled').map((c) => c.original_offer_number));
  const free = open_offers.filter((o) => !taken.has(o.number));

  return (
    <div className="space-y-4 text-sm">
      <section aria-label="Hinweis Alix Austria" className="rounded-lg border border-border bg-card p-4">
        <h2 className="font-semibold">Alix Austria – gesonderter Übernahmeprozess</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Der Mandant Alix Austria bleibt gesperrt. Hier wird je Angebot ein Übernahmefall für die rechtlich berechtigte deutsche Gesellschaft vorbereitet: getrennte deutsche Kundenanlage,
          Berechtigung, bestätigte Steuerregel und Bestätigung des einzelnen Falls – jeweils mit Nachweis. Es wird nichts vorbelegt. Originalangebote und Austria-Kunden werden nicht verändert;
          ein bestätigter Fall erzeugt noch kein Angebot und keinen Versand – das folgt erst nach gesonderter Freigabe.
        </p>
        <p className="mt-2 text-xs">{open_offers.length} offene Austria-Angebote · {cases.filter((c) => c.status === 'draft').length} Entwürfe · {cases.filter((c) => c.status === 'confirmed').length} bestätigte Fälle</p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <Label className="text-xs">Austria-Angebot für einen neuen Übernahmefall</Label>
            <Select value={offerId} onValueChange={setOfferId}>
              <SelectTrigger aria-label="Austria-Angebot wählen"><SelectValue placeholder="Angebot wählen" /></SelectTrigger>
              <SelectContent>{free.map((o) => <SelectItem key={o.id} value={o.id}>{o.number} · {o.customer ?? 'Kunde'} · {fmtMoney(o.gross, 'EUR')} · {fmtDate(o.date)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <Button size="sm" disabled={busy || !offerId} onClick={() => run(async () => { await loCall('at_case_save', { offer_id: offerId }); setOfferId(''); }, 'Übernahmefall als Entwurf angelegt.')}>Entwurf anlegen</Button>
        </div>
      </section>

      {cases.length === 0 && <p className="text-xs text-muted-foreground">Noch kein Übernahmefall angelegt.</p>}
      <ul className="space-y-2">
        {cases.map((c) => (
          <li key={c.id} className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{c.original_offer_number}</span> · {c.at_customer_name ?? 'Kunde'} · <span className={c.status === 'confirmed' ? 'text-emerald-500' : c.status === 'cancelled' ? 'text-muted-foreground' : 'text-amber-500'}>{STATUS[c.status]}</span>{c.confirmed_at ? ` am ${fmtDate(c.confirmed_at)}` : ''}</div>
              <div className="flex gap-1.5">
                {c.status === 'draft' && <Button size="sm" variant="outline" className="h-8" onClick={() => (openId === c.id ? setOpenId(null) : edit(c))}>{openId === c.id ? 'Schließen' : 'Bearbeiten'}</Button>}
                {c.status !== 'cancelled' && <Button size="sm" variant="ghost" className="h-8" disabled={busy} onClick={() => { const reason = window.prompt('Grund für das Zurückziehen des Übernahmefalls:'); if (reason) run(() => loCall('at_case_cancel', { id: c.id, reason }), 'Übernahmefall zurückgezogen.'); }}>Zurückziehen</Button>}
              </div>
            </div>
            {c.status === 'draft' && c.missing.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-amber-500">{c.missing.map((m) => <li key={m}>{m}</li>)}</ul>}
            {c.status === 'confirmed' && <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.authorized_entity} · deutsche Kundenanlage: {c.de_customer_name} · Steuersatz {String(c.tax_rate).replace('.', ',')} % laut {c.tax_confirmed_by}. Das Angebot für den deutschen Neuvorgang wird erst nach gesonderter Freigabe angelegt.</p>}
            {c.status === 'cancelled' && c.cancel_reason && <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">Grund: {c.cancel_reason}</p>}

            {openId === c.id && c.status === 'draft' && (
              <div className="mt-3 space-y-3 border-t border-border pt-3">
                <div>
                  <Label className="text-xs">Getrennte deutsche Kundenanlage</Label>
                  <p className="text-xs [overflow-wrap:anywhere]">{c.de_customer_name ? <>Zugeordnet: <span className="font-medium">{c.de_customer_name}</span> <Button size="sm" variant="ghost" className="h-6 px-2" disabled={busy} onClick={() => run(() => loCall('at_case_save', { id: c.id, de_customer_id: null }), 'Zuordnung entfernt.')}>Entfernen</Button></> : <span className="text-muted-foreground">Noch nicht zugeordnet. Austria-Kunden können nicht gewählt werden; eine fehlende deutsche Kundenanlage bitte zuerst in der Kundenverwaltung anlegen.</span>}</p>
                  <div className="mt-1 flex gap-2">
                    <Input aria-label="Deutschen Kunden suchen" placeholder="Firmen- oder Personenname" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') find(); }} />
                    <Button size="sm" variant="outline" disabled={search.trim().length < 2} onClick={find}>Suchen</Button>
                  </div>
                  {hits.length > 0 && <ul className="mt-1 space-y-1 text-xs">{hits.map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-2 rounded border border-border/60 px-2 py-1"><span className="min-w-0 [overflow-wrap:anywhere]">{h.name}{h.contact ? ` · ${h.contact}` : ''}</span>
                      <Button size="sm" variant="ghost" className="h-6 px-2" disabled={busy} onClick={() => run(async () => { await loCall('at_case_save', { id: c.id, de_customer_id: h.id }); setHits([]); }, 'Deutsche Kundenanlage zugeordnet.')}>Zuordnen</Button></li>
                  ))}</ul>}
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  {TEXT_FIELDS.map(([k, label, hint, long]) => (
                    <div key={k} className={long ? 'md:col-span-2' : ''}>
                      <Label className="text-xs" htmlFor={`${c.id}-${k}`}>{label}</Label>
                      {long ? <Textarea id={`${c.id}-${k}`} rows={2} placeholder={hint} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                        : <Input id={`${c.id}-${k}`} placeholder={hint} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />}
                    </div>
                  ))}
                  <div>
                    <Label className="text-xs" htmlFor={`${c.id}-rate`}>Bestätigter Steuersatz in %</Label>
                    <Input id={`${c.id}-rate`} inputMode="decimal" placeholder="keine Vorbelegung" value={form.tax_rate ?? ''} onChange={(e) => setForm({ ...form, tax_rate: e.target.value })} />
                  </div>
                </div>
                <Button size="sm" disabled={busy} onClick={() => save(c)}>Entwurf speichern</Button>
                <div className="rounded-md border border-border/60 p-2">
                  <p className="text-xs text-muted-foreground">Fall bestätigen: nur möglich, wenn alle Angaben mit Nachweis gespeichert sind. Danach ist der Fall nicht mehr änderbar, nur noch zurückziehbar. Zur Bestätigung „{confirm_phrase}“ eingeben.</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Input aria-label="Bestätigungssatz" className="w-56" value={phrase} onChange={(e) => setPhrase(e.target.value)} />
                    <Button size="sm" variant="outline" disabled={busy || c.missing.length > 0 || phrase !== confirm_phrase} onClick={() => run(async () => { await loCall('at_case_confirm', { id: c.id, confirm_phrase: phrase }); setOpenId(null); }, 'Fall bestätigt.')}>Fall bestätigen</Button>
                  </div>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
