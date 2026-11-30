import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, Save, Trash2, Plus, X, BookOpen } from 'lucide-react';
import { toast } from 'sonner';
import { KatalogPickerDialog, type KatalogPickResult } from '@/components/catalog/KatalogPickerDialog';
import LineDiscountInput from '@/components/sales/LineDiscountInput';
import { calcLineDiscount, orderItemDiscount, orderItemDiscountFields, type LineDiscountMode } from '@/lib/sales/line-discount';

interface Props {
  orderId: string;
  orderNumber?: string | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

interface Item {
  id: string;
  item_name: string | null;
  sku: string | null;
  quantity: number | null;
  rate: number | null;
  amount: number | null;
  item_order?: number | null;
  discount?: number | null;
  raw_data?: Record<string, any> | null;
  // Positionsrabatt vom Einzelpreis (Prozent oder Betrag je Stück)
  discount_mode?: LineDiscountMode;
  discount_value?: number;
  _isNew?: boolean;
}

const withAmount = (it: Item): Item => ({ ...it, amount: it.quantity != null && it.rate != null ? calcLineDiscount(it).lineTotal : it.amount });

export default function OrderItemsEditDialog({ orderId, orderNumber, open, onClose, onSaved }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRemovedIds([]);
    setNote('');
    (async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from('order_items')
        .select('id, item_name, sku, quantity, rate, amount, item_order, discount, raw_data')
        .eq('order_id', orderId)
        .order('item_order', { ascending: true });
      if (error) toast.error('Fehler beim Laden: ' + error.message);
      setItems(((data ?? []) as Item[]).map(it => {
        const d = orderItemDiscount(it as any);
        return { ...it, discount_mode: d.mode, discount_value: d.hasDiscount ? (d.mode === 'pct' ? d.value : d.unitDiscount) : 0 };
      }));
      setLoading(false);
    })();
  }, [open, orderId]);

  const patchItem = (id: string, patch: Partial<Item>) => {
    setItems(prev => prev.map(it => {
      if (it.id !== id) return it;
      return withAmount({ ...it, ...patch });
    }));
  };

  const removeItem = (id: string, isNew?: boolean) => {
    if (!isNew) setRemovedIds(prev => [...prev, id]);
    setItems(prev => prev.filter(it => it.id !== id));
  };

  const addItem = () => {
    setItems(prev => [...prev, {
      id: `new-${crypto.randomUUID()}`,
      item_name: '',
      sku: '',
      quantity: 1,
      rate: 0,
      amount: 0,
      item_order: (prev[prev.length - 1]?.item_order ?? prev.length) + 1,
      discount_mode: 'pct',
      discount_value: 0,
      _isNew: true,
    }]);
  };

  const addFromCatalog = (picked: KatalogPickResult[]) => {
    setItems(prev => {
      const startOrder = (prev[prev.length - 1]?.item_order ?? prev.length) + 1;
      const additions: Item[] = picked.map((p, i) => ({
        id: `new-${crypto.randomUUID()}`,
        item_name: p.name,
        sku: p.sku,
        quantity: p.quantity,
        rate: p.rate,
        amount: p.quantity * p.rate,
        item_order: startOrder + i,
        _isNew: true,
      }));
      return [...prev, ...additions];
    });
    toast.success(`${picked.length} Artikel aus Katalog übernommen`);
  };

  const newTotal = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);

  async function handleSave() {
    setSaving(true);
    try {
      // Delete removed
      if (removedIds.length > 0) {
        const { error } = await supabase.from('order_items').delete().in('id', removedIds);
        if (error) throw error;
      }

      // Update existing & insert new
      for (const it of items) {
        if (it._isNew) {
          const disc = orderItemDiscountFields(it);
          const { error } = await supabase.from('order_items').insert({
            order_id: orderId,
            item_name: it.item_name,
            sku: it.sku,
            quantity: it.quantity,
            rate: it.rate,
            discount: disc.discount,
            amount: disc.amount,
            raw_data: disc.line_discount ? { line_discount: disc.line_discount } : null,
            item_order: it.item_order ?? 0,
          });
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('order_items')
            .update((() => {
              const disc = orderItemDiscountFields(it);
              const { line_discount: _old, ...restRaw } = (it.raw_data ?? {}) as Record<string, any>;
              const raw = disc.line_discount ? { ...restRaw, line_discount: disc.line_discount } : restRaw;
              return {
                item_name: it.item_name,
                sku: it.sku,
                quantity: it.quantity,
                rate: it.rate,
                discount: disc.discount,
                amount: disc.amount,
                raw_data: Object.keys(raw).length ? raw : null,
              };
            })())
            .eq('id', it.id);
          if (error) throw error;
        }
      }

      // Preserve current status (especially 'teilgeliefert') so the order
      // doesn't disappear from its list after editing positions.
      const { data: curOrd } = await supabase
        .from('orders')
        .select('order_status')
        .eq('id', orderId)
        .maybeSingle();
      const keepStatus = curOrd?.order_status === 'teilgeliefert'
        ? 'teilgeliefert'
        : 'offen';
      const { error: ordErr } = await supabase
        .from('orders')
        .update({ total_amount: newTotal, order_status: keepStatus })
        .eq('id', orderId);
      if (ordErr) throw ordErr;

      await supabase.from('order_notes').insert({
        order_id: orderId,
        note_text: `Artikelliste bearbeitet. Neuer Betrag: ${newTotal.toFixed(2)}${note ? ` — ${note}` : ''}`,
        note_type: 'correction',
        is_internal: true,
      });

      toast.success('Auftrag aktualisiert');
      onSaved();
      onClose();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'Unbekannter Fehler';
      toast.error('Fehler beim Speichern: ' + message);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-background/80 px-4 py-8 backdrop-blur-sm">
      <div className="relative w-full max-w-4xl max-h-[85vh] overflow-y-auto rounded-lg border border-border bg-background p-6 shadow-lg">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="absolute right-4 top-4 rounded-sm opacity-70 hover:opacity-100 focus:outline-none disabled:pointer-events-none disabled:opacity-40"
          aria-label="Schließen"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="mb-4 pr-8">
          <h2 className="font-display text-lg font-semibold leading-none tracking-tight">Artikelliste bearbeiten {orderNumber ? `– ${orderNumber}` : ''}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Artikel hinzufügen, entfernen oder ändern. Der Auftrag wird neu berechnet und auf Status „offen" gesetzt.
          </p>
        </div>

        {loading ? (
          <div className="py-12 text-center"><Loader2 className="w-6 h-6 animate-spin text-primary mx-auto" /></div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border border-border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50">
                  <tr>
                    <th className="text-left px-3 py-2 text-muted-foreground font-medium">Artikel</th>
                    <th className="text-left px-3 py-2 text-muted-foreground font-medium w-32">SKU</th>
                    <th className="text-right px-3 py-2 text-muted-foreground font-medium w-28">Preis</th>
                    <th className="text-right px-3 py-2 text-muted-foreground font-medium w-24">Menge</th>
                    <th className="text-left px-3 py-2 text-muted-foreground font-medium w-36">Rabatt</th>
                    <th className="text-right px-3 py-2 text-muted-foreground font-medium w-28">Betrag</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map(it => (
                    <tr key={it.id} className={it._isNew ? 'bg-primary/5' : ''}>
                      <td className="px-2 py-1.5">
                        <Input
                          value={it.item_name ?? ''}
                          onChange={e => patchItem(it.id, { item_name: e.target.value })}
                          className="h-8 bg-secondary border-border"
                          placeholder="Artikelname"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          value={it.sku ?? ''}
                          onChange={e => patchItem(it.id, { sku: e.target.value })}
                          className="h-8 bg-secondary border-border"
                          placeholder="SKU"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          type="number"
                          step="0.01"
                          value={it.rate ?? ''}
                          onChange={e => patchItem(it.id, { rate: e.target.value === '' ? null : parseFloat(e.target.value) })}
                          className="h-8 text-right bg-secondary border-border"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.quantity ?? ''}
                          onChange={e => patchItem(it.id, { quantity: e.target.value === '' ? null : parseFloat(e.target.value) })}
                          className="h-8 text-right bg-secondary border-border"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <LineDiscountInput mode={it.discount_mode} value={it.discount_value}
                          label={`Rabatt ${it.item_name || 'Position'}`}
                          onChange={({ mode, value }) => patchItem(it.id, { discount_mode: mode, discount_value: value })} />
                      </td>
                      <td className="px-3 py-1.5 text-right font-medium text-foreground">
                        {it.amount != null ? Number(it.amount).toFixed(2) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => removeItem(it.id, it._isNew)}
                          title="Entfernen"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {items.length === 0 && (
                    <tr><td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">Keine Artikel.</td></tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-secondary/30 border-t border-border">
                    <td colSpan={5} className="px-3 py-2 text-right text-muted-foreground">Neuer Gesamtbetrag</td>
                    <td className="px-3 py-2 text-right font-display font-bold text-primary">{newTotal.toFixed(2)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={addItem} className="gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> Position hinzufügen
                </Button>
                <Button variant="outline" size="sm" onClick={() => setPickerOpen(true)} className="gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" /> Aus Katalog
                </Button>
              </div>
              <span className="text-xs text-muted-foreground">
                {removedIds.length > 0 && `${removedIds.length} zu löschen · `}
                {items.filter(i => i._isNew).length > 0 && `${items.filter(i => i._isNew).length} neu`}
              </span>
            </div>

            <div>
              <Label className="text-xs text-muted-foreground">Notiz (optional)</Label>
              <Input
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="Grund der Änderung..."
                className="bg-secondary border-border mt-1"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={onClose} disabled={saving}>Abbrechen</Button>
              <Button onClick={handleSave} disabled={saving} className="gold-gradient text-primary-foreground">
                {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
                Speichern
              </Button>
            </div>
          </div>
        )}
      </div>
      <KatalogPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onPicked={addFromCatalog}
        usedInType="order"
        usedInId={orderId}
      />
    </div>
  );
}
