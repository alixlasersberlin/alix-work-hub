import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import type { ViewRow } from '@/lib/sales/offer-control-view';
import { fmtDate, fmtHours, fmtMoney, offerEditPath, UrgencyBadge } from './shared';

export type Filters = {
  search: string; employee: string; stage: string; contact: string; minAge: string; minValue: string; from: string; to: string;
};

const PROBLEM: Record<string, string> = { missing: 'Kein Berater', unmapped: 'Berater nicht zugeordnet', inactive: 'Mitarbeiter inaktiv' };

export function FilterBar({ f, set, employees, showEmployee }: {
  f: Filters; set: (k: keyof Filters, v: string) => void; employees: { id: string; name: string }[]; showEmployee: boolean;
}) {
  return <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
    <Input aria-label="Suche" placeholder="Angebotsnr., Kunde, Gerät" value={f.search} onChange={(e) => set('search', e.target.value)} className="xl:col-span-2" />
    {showEmployee && <NativeSelect value={f.employee} onChange={(v) => set('employee', v)} placeholder="Alle Mitarbeiter">
      {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
    </NativeSelect>}
    <NativeSelect value={f.stage} onChange={(v) => set('stage', v)} placeholder="Alle Erinnerungsstufen">
      <option value="0">Noch keine Stufe</option><option value="1">Stufe 1 (24 Std.)</option><option value="2">Stufe 2 (48 Std.)</option><option value="3">Stufe 3 (72 Std.)</option>
    </NativeSelect>
    <NativeSelect value={f.contact} onChange={(v) => set('contact', v)} placeholder="Kontaktstatus: alle">
      <option value="with">Mit Kundenkontakt</option><option value="without">Ohne Kundenkontakt</option>
    </NativeSelect>
    <Input aria-label="Mindestalter in Stunden" type="number" min={0} placeholder="Alter ab (Std.)" value={f.minAge} onChange={(e) => set('minAge', e.target.value)} />
    <Input aria-label="Mindestwert" type="number" min={0} placeholder="Wert ab (€)" value={f.minValue} onChange={(e) => set('minValue', e.target.value)} />
    <Input aria-label="Erstellt ab" type="date" value={f.from} onChange={(e) => set('from', e.target.value)} />
    <Input aria-label="Erstellt bis" type="date" value={f.to} onChange={(e) => set('to', e.target.value)} />
  </div>;
}

export function OfferTable({ rows, names, onOpen, loading }: {
  rows: ViewRow[]; names: Map<string, { name: string; isActive: boolean }>; onOpen: (r: ViewRow) => void; loading: boolean;
}) {
  return <div className="overflow-x-auto rounded-lg border">
    <Table>
      <TableHeader><TableRow>
        <TableHead>Angebot</TableHead><TableHead>Kunde</TableHead><TableHead>Gerät</TableHead><TableHead className="text-right">Wert</TableHead>
        <TableHead>Alter</TableHead><TableHead>Stufe</TableHead><TableHead>Verantwortlich</TableHead><TableHead>Letzter Kontakt</TableHead>
        <TableHead>Status</TableHead><TableHead className="sr-only">Aktion</TableHead>
      </TableRow></TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={10} className="py-10 text-center text-muted-foreground">Angebote werden geladen…</TableCell></TableRow>
          : rows.length === 0 ? <TableRow><TableCell colSpan={10} className="py-10 text-center text-muted-foreground">Keine Angebote für diese Auswahl.</TableCell></TableRow>
          : rows.map((r) => <TableRow key={r.offer_id}>
            <TableCell className="whitespace-nowrap font-medium"><Link className="underline-offset-2 hover:underline" to={offerEditPath(r.offer_number)}>{r.offer_number}</Link>
              <div className="text-xs text-muted-foreground">{fmtDate(r.offer_created_at)}</div></TableCell>
            <TableCell>{r.customerName}</TableCell>
            <TableCell className="max-w-[180px] truncate" title={r.device}>{r.device || '–'}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{fmtMoney(Number(r.offer_value), r.currency)}</TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">{fmtHours(r.age)}</TableCell>
            <TableCell>{r.stage || '–'}{r.escalated_at && <Badge variant="outline" className="ml-2 border-red-500/40 text-red-400">eskaliert</Badge>}</TableCell>
            <TableCell className="whitespace-nowrap">{r.responsibility_problem
              ? <span className="text-red-400">{PROBLEM[r.responsibility_problem] ?? r.responsibility_problem}{r.advisor_name ? ` („${r.advisor_name}“)` : ''}</span>
              : (r.responsibleId ? names.get(r.responsibleId)?.name ?? '–' : <span className="text-muted-foreground">{r.advisor_name || '–'}</span>)}</TableCell>
            <TableCell className="whitespace-nowrap">{r.last_contact_at ? fmtDate(r.last_contact_at) : <span className="text-orange-400">kein Kontakt</span>}
              {r.callbackOverdue && <div className="text-xs text-red-400">Rückruf überfällig</div>}</TableCell>
            <TableCell><UrgencyBadge urgency={r.urgency} label={r.urgencyLabel} /></TableCell>
            <TableCell><Button size="sm" variant="outline" onClick={() => onOpen(r)}>Kontakte</Button></TableCell>
          </TableRow>)}
      </TableBody>
    </Table>
  </div>;
}
