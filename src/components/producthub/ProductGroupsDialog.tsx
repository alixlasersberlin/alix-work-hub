import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderTree, Loader2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { phSaveSetting, phUpdateProduct } from '@/lib/producthub/api';
import {
  GROUPS_SETTING_KEY, GROUP_NAME_MAX, applyGroupChange, cleanGroup, groupNameError, groupOverview, mergeTarget, nextStored,
  storedGroups, type GroupProduct, type GroupRow,
} from '@/lib/producthub/productGroups';

const db = supabase as any;
export const PRODUCT_GROUPS_QUERY = ['ph-product-groups'];
const NO_GROUP = '';

async function loadGroups(): Promise<{ products: GroupProduct[]; stored: string[] }> {
  const products: GroupProduct[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('ph_products').select('id,name,product_group').order('id').range(from, from + 999);
    if (error) throw error;
    products.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const { data: setting, error } = await db.from('ph_settings').select('value').eq('key', GROUPS_SETTING_KEY).maybeSingle();
  if (error) throw error;
  return { products, stored: storedGroups(setting?.value) };
}

/** Namen aller Warengruppen, z. B. als Vorschlagsliste im Geräteeditor. */
export function useProductGroupNames(): string[] {
  const { data } = useQuery({ queryKey: PRODUCT_GROUPS_QUERY, queryFn: loadGroups });
  return useMemo(() => (data ? groupOverview(data.products, data.stored).map(row => row.name) : []), [data]);
}

type Pending = { kind: 'rename'; group: GroupRow; value: string } | { kind: 'delete'; group: GroupRow; moveTo: string } | null;

export function ProductGroupsButton({ canWrite, canDelete, onChanged }: { canWrite: boolean; canDelete: boolean; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><FolderTree className="h-4 w-4 mr-2" /> Warengruppen verwalten</Button>
      {open && <ProductGroupsDialog canWrite={canWrite} canDelete={canDelete} onChanged={onChanged} onClose={() => setOpen(false)} />}
    </>
  );
}

function ProductGroupsDialog({ canWrite, canDelete, onChanged, onClose }: { canWrite: boolean; canDelete: boolean; onChanged?: () => void; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data, error, isPending } = useQuery({ queryKey: PRODUCT_GROUPS_QUERY, queryFn: loadGroups });
  const [search, setSearch] = useState('');
  const [newName, setNewName] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const rows = useMemo(() => (data ? groupOverview(data.products, data.stored) : []), [data]);
  const names = rows.map(row => row.name);
  const shown = rows.filter(row => row.name.toLocaleLowerCase('de').includes(search.trim().toLocaleLowerCase('de')));
  const withoutGroup = data ? data.products.filter(product => !cleanGroup(product.product_group)).length : 0;

  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: PRODUCT_GROUPS_QUERY }); onChanged?.(); };
  const fail = (e: unknown) => toast.error(`Nicht gespeichert: ${String((e as any)?.message ?? e)}`);

  const create = async () => {
    const problem = groupNameError(newName, names);
    if (problem || !data) return;
    setBusy('Warengruppe wird angelegt …');
    try {
      await phSaveSetting(GROUPS_SETTING_KEY, { groups: nextStored(data.stored, { add: newName }) });
      toast.success(`Warengruppe „${cleanGroup(newName)}“ angelegt`);
      setNewName('');
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  /** Geräte einzeln umstellen, danach die Namensliste nachziehen. Bei einem Fehler bleibt die alte Gruppe bestehen. */
  const move = async (group: GroupRow, to: string | null, done: string) => {
    if (!data) return;
    setBusy('Wird gespeichert …');
    try {
      const result = await applyGroupChange(data.products, group.name, to, phUpdateProduct,
        (count, total) => setBusy(`Gerät ${count} von ${total} gespeichert …`));
      if (result.failed) {
        toast.error(`Abgebrochen bei „${result.failed.name}“: ${result.failed.reason}. ${result.changed} Geräte geändert, ${result.notAttempted + 1} unverändert.`, { duration: 15000 });
      } else {
        const stored = nextStored(data.stored, { remove: group.name, add: to });
        if (stored.join('|') !== data.stored.join('|')) await phSaveSetting(GROUPS_SETTING_KEY, { groups: stored });
        toast.success(`${done}${result.changed ? ` · ${result.changed} ${result.changed === 1 ? 'Gerät' : 'Geräte'} geändert` : ''}`);
        setPending(null);
      }
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  const renameError = pending?.kind === 'rename' ? groupNameError(pending.value, names, pending.group.name) : null;
  const merge = pending?.kind === 'rename' ? mergeTarget(pending.value, names, pending.group.name) : null;
  const createError = newName.trim() ? groupNameError(newName, names) : null;

  return (
    <Dialog open onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Warengruppen verwalten</DialogTitle>
          <DialogDescription>
            Die Warengruppe ist das Feld „Produktgruppe“ der Geräte. Umbenennen und Löschen ändern dieses Feld bei allen Geräten der Gruppe – die Geräte selbst bleiben erhalten.
          </DialogDescription>
        </DialogHeader>

        {isPending && <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Warengruppen werden geladen …</div>}
        {error && <p role="alert" className="text-sm text-destructive">Warengruppen konnten nicht geladen werden: {String((error as any)?.message ?? error)}</p>}

        {data && !pending && (
          <div className="space-y-4">
            {canWrite && (
              <form className="space-y-1.5" onSubmit={e => { e.preventDefault(); void create(); }}>
                <Label htmlFor="new-product-group" className="text-xs">Neue Warengruppe</Label>
                <div className="flex gap-2">
                  <Input id="new-product-group" value={newName} maxLength={GROUP_NAME_MAX} placeholder="z. B. Hautanalyse" onChange={e => setNewName(e.target.value)} disabled={!!busy} />
                  <Button type="submit" size="sm" disabled={!!busy || !newName.trim() || !!createError}><Plus className="h-4 w-4 mr-1" /> Anlegen</Button>
                </div>
                {createError && <p className="text-xs text-destructive">{createError}</p>}
              </form>
            )}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Warengruppen durchsuchen" className="pl-9" placeholder="Warengruppe suchen" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <ScrollArea className="h-[340px] rounded-md border border-border">
              <ul className="divide-y divide-border">
                {shown.map(row => (
                  <li key={row.name} className="flex items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1 break-words text-sm">{row.name}</span>
                    <Badge variant="outline" className="shrink-0">{row.count} {row.count === 1 ? 'Gerät' : 'Geräte'}</Badge>
                    {canWrite && <Button size="sm" variant="ghost" aria-label={`${row.name} ändern`} disabled={!!busy} onClick={() => setPending({ kind: 'rename', group: row, value: row.name })}><Pencil className="h-4 w-4" /></Button>}
                    {canDelete && <Button size="sm" variant="ghost" aria-label={`${row.name} löschen`} disabled={!!busy} onClick={() => setPending({ kind: 'delete', group: row, moveTo: NO_GROUP })}><Trash2 className="h-4 w-4 text-destructive" /></Button>}
                  </li>
                ))}
                {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Keine Warengruppe gefunden.</li>}
              </ul>
            </ScrollArea>
            <p className="text-xs text-muted-foreground">{rows.length} Warengruppen · {withoutGroup} Geräte ohne Warengruppe{!canDelete && canWrite ? ' · Löschen darf nur ein Super Admin.' : ''}</p>
          </div>
        )}

        {data && pending?.kind === 'rename' && (
          <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (!renameError) void move(pending.group, cleanGroup(pending.value), merge ? `Mit „${merge}“ zusammengelegt` : 'Warengruppe umbenannt'); }}>
            <Label htmlFor="rename-product-group" className="text-xs">Neuer Name für „{pending.group.name}“</Label>
            <Input id="rename-product-group" autoFocus value={pending.value} maxLength={GROUP_NAME_MAX} disabled={!!busy} onChange={e => setPending({ ...pending, value: e.target.value })} />
            {renameError && pending.value !== pending.group.name && <p className="text-xs text-destructive">{renameError}</p>}
            {merge && <p className="text-xs text-warning">„{merge}“ gibt es bereits – beide Warengruppen werden zusammengelegt.</p>}
            <p className="text-sm text-muted-foreground">
              {pending.group.count === 0 ? 'Diese Warengruppe enthält keine Geräte.' : `Das Feld „Produktgruppe“ wird bei ${pending.group.count} ${pending.group.count === 1 ? 'Gerät' : 'Geräten'} geändert und im Änderungsprotokoll festgehalten.`}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={() => setPending(null)}>Abbrechen</Button>
              <Button type="submit" size="sm" disabled={!!busy || !!renameError}>{busy ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{busy}</> : 'Umbenennen'}</Button>
            </div>
          </form>
        )}

        {data && pending?.kind === 'delete' && (
          <div className="space-y-3">
            <p className="text-sm">Warengruppe <strong>„{pending.group.name}“</strong> löschen?</p>
            {pending.group.count > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor="move-product-group" className="text-xs">Was passiert mit den {pending.group.count} {pending.group.count === 1 ? 'Gerät' : 'Geräten'} dieser Gruppe?</Label>
                <select id="move-product-group" className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm" value={pending.moveTo} disabled={!!busy}
                  onChange={e => setPending({ ...pending, moveTo: e.target.value })}>
                  <option value={NO_GROUP}>Ohne Warengruppe lassen</option>
                  {names.filter(name => name !== pending.group.name).map(name => <option key={name} value={name}>Verschieben nach: {name}</option>)}
                </select>
                <p className="text-xs text-muted-foreground">Die Geräte werden nicht gelöscht. Nur das Feld „Produktgruppe“ wird geändert und im Änderungsprotokoll festgehalten.</p>
              </div>
            ) : <p className="text-sm text-muted-foreground">Diese Warengruppe enthält keine Geräte.</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" disabled={!!busy} onClick={() => setPending(null)}>Abbrechen</Button>
              <Button variant="destructive" size="sm" disabled={!!busy} onClick={() => void move(pending.group, pending.moveTo || null, 'Warengruppe gelöscht')}>
                {busy ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{busy}</> : 'Warengruppe löschen'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
