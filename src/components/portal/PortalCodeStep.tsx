import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, MailCheck } from 'lucide-react';

type Props = {
  emailHint: string;
  loading: boolean;
  error: string | null;
  onSubmit: (code: string) => void;
  onResend: () => void;
  onBack: () => void;
};

/** Second portal step: the customer enters the six-digit code sent to their stored e-mail address. */
export function PortalCodeStep({ emailHint, loading, error, onSubmit, onResend, onBack }: Props) {
  const [code, setCode] = useState('');
  const valid = /^\d{6}$/.test(code);
  return (
    <form
      onSubmit={e => { e.preventDefault(); if (valid) onSubmit(code); }}
      className="space-y-4"
    >
      <div className="flex items-start gap-3 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
        <MailCheck className="w-5 h-5 shrink-0 text-primary mt-0.5" />
        <p>Wir haben einen 6-stelligen Code an {emailHint || 'Ihre E-Mail-Adresse'} gesendet. Der Code ist 10 Minuten gültig.</p>
      </div>
      <div>
        <Label htmlFor="portal-code">Bestätigungscode</Label>
        <Input
          id="portal-code"
          value={code}
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="123456"
          className="mt-1.5 h-12 text-center text-xl tracking-[0.5em]"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
        />
      </div>
      {error && (
        <div className="text-sm font-medium text-destructive-foreground bg-destructive/90 border border-destructive rounded-md p-3 shadow-sm">
          {error}
        </div>
      )}
      <Button type="submit" disabled={loading || !valid} className="w-full h-11">
        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Code bestätigen'}
      </Button>
      <div className="flex justify-between text-sm">
        <Button type="button" variant="link" className="px-0" onClick={onBack} disabled={loading}>Angaben ändern</Button>
        <Button type="button" variant="link" className="px-0" onClick={onResend} disabled={loading}>Neuen Code senden</Button>
      </div>
    </form>
  );
}
