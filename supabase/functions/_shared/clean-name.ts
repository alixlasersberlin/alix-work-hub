// Namensfelder aus Importen: unsichtbare Steuer- und Formatzeichen entfernen (z. B. U+202A vor dem Namen),
// damit Rechnungs- und Kundennamen zeichengleich vergleichbar bleiben. raw_data bleibt unverändert.
// ZWJ/ZWNJ (U+200C/U+200D) bleiben erhalten, weil sie in manchen Schriften zum Namen gehören.
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

export function cleanName(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).replace(/[\t\r\n]+/g, ' ').replace(INVISIBLE, '').replace(/\s{2,}/g, ' ').trim();
  return s || null;
}
