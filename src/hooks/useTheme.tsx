import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react';

export type Theme = 'dark' | 'light';

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (t: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  toggleTheme: () => {},
  setTheme: () => {},
});

export function parseTheme(value: string | null): Theme {
  return value === 'dark' ? 'dark' : 'light';
}

function apply(theme: Theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove(theme === 'dark' ? 'light' : 'dark');
  root.classList.add(theme);
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    try { return parseTheme(localStorage.getItem('app-theme')); } catch { return 'light'; }
  });

  useEffect(() => {
    apply(theme);
    try { localStorage.setItem('app-theme', theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'app-theme') setThemeState(parseTheme(event.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((value: Theme) => setThemeState(value), []);
  const toggleTheme = useCallback(() => setThemeState(value => value === 'light' ? 'dark' : 'light'), []);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);

export function bootTheme() {
  try {
    const t = parseTheme(typeof localStorage !== 'undefined' ? localStorage.getItem('app-theme') : null);
    apply(t);
  } catch { apply('light'); }
}
