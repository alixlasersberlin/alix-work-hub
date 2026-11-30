import { Input } from '@/components/ui/input';
import type { LineDiscountMode } from '@/lib/sales/line-discount';

interface Props {
  mode: LineDiscountMode | undefined | null;
  value: number | undefined | null;
  onChange: (next: { mode: LineDiscountMode; value: number }) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}

/** Rabatt je Position: Zahl plus Umschalter Prozent / Betrag je Stück. */
export default function LineDiscountInput({ mode, value, onChange, disabled, label = 'Rabatt', className }: Props) {
  const m: LineDiscountMode = mode === 'eur' ? 'eur' : 'pct';
  return (
    <div className={`flex ${className ?? ''}`}>
      <Input
        type="number"
        min={0}
        step={0.01}
        aria-label={label}
        value={value ? value : ''}
        placeholder="0"
        disabled={disabled}
        onChange={e => onChange({ mode: m, value: Math.max(0, Number(e.target.value) || 0) })}
        className="bg-secondary border-border h-8 rounded-r-none text-right"
      />
      <div className="flex rounded-r-md border border-l-0 border-border overflow-hidden shrink-0">
        {(['pct', 'eur'] as const).map(opt => (
          <button key={opt} type="button" disabled={disabled}
            aria-label={opt === 'pct' ? `${label} in Prozent` : `${label} als Betrag je Stück`}
            aria-pressed={m === opt}
            onClick={() => onChange({ mode: opt, value: Number(value) || 0 })}
            className={`px-2 text-xs ${m === opt ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>
            {opt === 'pct' ? '%' : '€'}
          </button>
        ))}
      </div>
    </div>
  );
}
