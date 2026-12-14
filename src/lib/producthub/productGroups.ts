/**
 * Warengruppen im Product Hub: Sie sind der Text im Feld „Produktgruppe“ der Geräte.
 * Leere, neu angelegte Gruppen stehen zusätzlich als Namensliste in den bestehenden Product-Hub-Einstellungen.
 * Umbenennen und Löschen ändern ausschließlich dieses eine Feld, Gerät für Gerät über den bestehenden Speicherweg.
 */
export const GROUPS_SETTING_KEY = 'product_groups';
export const GROUP_NAME_MAX = 120;

export type GroupProduct = { id: string; name?: string | null; product_group?: string | null };
export type GroupRow = { name: string; count: number };
export type GroupChangeResult = { changed: number; failed: { id: string; name: string; reason: string } | null; notAttempted: number };

export const cleanGroup = (value: unknown): string => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');
const same = (a: string, b: string) => a.toLocaleLowerCase('de') === b.toLocaleLowerCase('de');

/** Gespeicherte Namensliste lesen; alles Unbrauchbare wird ignoriert. */
export function storedGroups(value: unknown): string[] {
  const raw = value && typeof value === 'object' ? (value as { groups?: unknown }).groups : null;
  const out: string[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const name = cleanGroup(item);
    if (name && !out.some(existing => same(existing, name))) out.push(name);
  }
  return out;
}

/** Alle Warengruppen mit Geräteanzahl: verwendete Gruppen plus angelegte, noch leere Gruppen. */
export function groupOverview(products: GroupProduct[], stored: string[]): GroupRow[] {
  const counts = new Map<string, number>();
  for (const product of products) {
    const name = cleanGroup(product.product_group);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  for (const name of stored) if (![...counts.keys()].some(used => same(used, name))) counts.set(name, 0);
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Prüft einen neuen Namen. `current` ist beim Umbenennen der bisherige Name. Rückgabe: Fehlertext oder null. */
export function groupNameError(input: unknown, existing: string[], current?: string): string | null {
  const name = cleanGroup(input);
  if (!name) return 'Bitte einen Namen eingeben.';
  if (name.length > GROUP_NAME_MAX) return `Der Name darf höchstens ${GROUP_NAME_MAX} Zeichen haben.`;
  if (current !== undefined && name === current) return 'Der Name ist unverändert.';
  if (current === undefined && existing.some(other => same(other, name))) return 'Diese Warengruppe gibt es bereits.';
  return null;
}

/** Beim Umbenennen: trifft der neue Name eine andere bestehende Gruppe, werden beide zusammengelegt. */
export const mergeTarget = (input: unknown, existing: string[], current: string): string | null =>
  existing.find(other => other !== current && same(other, cleanGroup(input))) ?? null;

export const productsInGroup = (products: GroupProduct[], group: string): GroupProduct[] =>
  products.filter(product => cleanGroup(product.product_group) === group);

/** Namensliste nach einer Änderung: `remove` entfällt, `add` kommt hinzu (ohne Dubletten). */
export function nextStored(stored: string[], change: { add?: string | null; remove?: string | null }): string[] {
  const kept = change.remove ? stored.filter(name => !same(name, change.remove as string)) : [...stored];
  const add = cleanGroup(change.add);
  if (add && !kept.some(name => same(name, add))) kept.push(add);
  return kept.sort((a, b) => a.localeCompare(b, 'de'));
}

/**
 * Setzt die Warengruppe der Geräte von `from` auf `to` (null = ohne Warengruppe), ein Gerät nach dem anderen.
 * Beim ersten Fehler wird angehalten, damit kein unklarer Zwischenstand weiter wächst.
 */
export async function applyGroupChange(
  products: GroupProduct[], from: string, to: string | null,
  update: (id: string, patch: { product_group: string | null }) => Promise<unknown>,
  onProgress?: (done: number, total: number) => void,
): Promise<GroupChangeResult> {
  const targets = productsInGroup(products, from);
  const value = to === null ? null : cleanGroup(to) || null;
  let changed = 0;
  for (const product of targets) {
    try {
      await update(product.id, { product_group: value });
      changed++;
      onProgress?.(changed, targets.length);
    } catch (error) {
      const reason = String((error as { message?: string })?.message ?? error ?? 'Unbekannter Fehler');
      return { changed, failed: { id: product.id, name: product.name ?? product.id, reason }, notAttempted: targets.length - changed - 1 };
    }
  }
  return { changed, failed: null, notAttempted: 0 };
}
