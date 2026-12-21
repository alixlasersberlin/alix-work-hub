const LANGUAGES = ['Deutsch', 'Englisch', 'Französisch', 'Italienisch', 'Spanisch', 'Portugiesisch', 'Niederländisch', 'Polnisch', 'Tschechisch', 'Türkisch', 'Russisch', 'Ukrainisch', 'Arabisch', 'Griechisch', 'Rumänisch', 'Ungarisch', 'Kroatisch', 'Serbisch', 'Bulgarisch', 'Dänisch', 'Schwedisch', 'Norwegisch', 'Finnisch', 'Chinesisch', 'Japanisch'];
const BY_KEY = new Map(LANGUAGES.map(name => [name.toLowerCase(), name]));

/** Maps a request value to a fixed language name; free text never reaches the model instruction. */
export function replyLanguage(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return BY_KEY.get(value.trim().toLowerCase()) ?? null;
}
