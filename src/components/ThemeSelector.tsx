import { Moon, Sun } from 'lucide-react';
import { useTheme, type Theme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';

/** Shared appearance choice for the start page, workspaces and preferences. */
export default function ThemeSelector() {
  const { theme, setTheme } = useTheme();
  return (
    <div role="group" aria-label="Erscheinungsbild" className="inline-flex shrink-0 items-center rounded-xl border border-border bg-card p-1 text-card-foreground">
      {([{ value: 'light', label: 'Hell', Icon: Sun }, { value: 'dark', label: 'Dunkel', Icon: Moon }] as const).map(({ value, label, Icon }) => (
        <button key={value} type="button" aria-label={label} aria-pressed={theme === value}
          onClick={() => setTheme(value as Theme)}
          className={cn('inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            theme === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')}>
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}