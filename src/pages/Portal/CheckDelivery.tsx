import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { ArrowRight, LifeBuoy, RotateCcw, Search, ShieldCheck } from 'lucide-react';
import { BookingLayout } from '@/components/esc/public/BookingLayout';
import { CheckSequence } from '@/components/portal/check/CheckSequence';
import { DeliveryResult, type CheckResult } from '@/components/portal/check/DeliveryResult';
import { PortalCodeStep } from '@/components/portal/PortalCodeStep';
import { portalErrorText, portalLookup, type PortalLookupResult } from '@/lib/portal/portalLookup';
import '@/styles/delivery-check.css';

type Mode = 'form' | 'code' | 'sequence' | 'result' | 'notfound';

export default function CheckDelivery() {
  const navigate = useNavigate();
  const [orderNumber, setOrderNumber] = useState('');
  const [zip, setZip] = useState('');
  const [email, setEmail] = useState('');
  const [mode, setMode] = useState<Mode>('form');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [emailHint, setEmailHint] = useState('');
  const [loading, setLoading] = useState(false);
  const lookupRef = useRef<Promise<PortalLookupResult> | null>(null);
  const creds = { order_number: orderNumber, zip, email };

  async function requestCode() {
    setError(null);
    setLoading(true);
    const r = await portalLookup(creds);
    setLoading(false);
    if (r.kind === 'code') { setChallenge(r.challenge); setEmailHint(r.emailHint); setMode('code'); return; }
    if (r.kind === 'error' && r.reason === 'not_found') { setMode('notfound'); return; }
    setError(portalErrorText(r.kind === 'error' ? r.reason : 'not_found'));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!orderNumber.trim() || !zip.trim() || !email.trim()) {
      setError('Bitte füllen Sie alle Felder aus.');
      return;
    }
    await requestCode();
  }

  function handleCode(code: string) {
    if (!challenge) return;
    setError(null);
    setMode('sequence');
    lookupRef.current = portalLookup(creds, { code, challenge });
  }

  // Animation endet erst, wenn die Abfrage abgeschlossen ist – späte Antworten
  // dürfen nicht verworfen werden ("nicht gefunden" trotz gültigem Auftrag).
  const finishSequence = useCallback(async () => {
    const r = await (lookupRef.current ?? Promise.resolve<PortalLookupResult>({ kind: 'error', reason: 'network' }));
    if (r.kind === 'ok') {
      setResult(r.data as CheckResult);
      setMode('result');
    } else {
      setError(portalErrorText(r.kind === 'error' ? r.reason : 'not_found'));
      setMode('code');
    }
  }, []);

  function reset() {
    setResult(null);
    setChallenge(null);
    setError(null);
    lookupRef.current = null;
    setMode('form');
  }

  return (
    <BookingLayout hideLegalLinks narrow>
      {mode === 'sequence' && <CheckSequence onDone={finishSequence} />}

      {mode === 'form' && (
        <div className="space-y-6">
          <div className="text-center pt-2 dc-reveal">
            <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight leading-tight">
              Wann kommt mein ALIX?
            </h1>
            <p className="text-muted-foreground mt-3">Lieferstatus in wenigen Sekunden prüfen.</p>
          </div>

          <Card className="border-primary/20 dc-reveal dc-d2">
            <CardContent className="p-6 sm:p-8">
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <Label htmlFor="dc-order">Auftrags- oder Kundennummer</Label>
                  <Input
                    id="dc-order"
                    value={orderNumber}
                    onChange={e => setOrderNumber(e.target.value)}
                    placeholder="z. B. AB-2026-04305"
                    className="mt-1.5 h-12 text-base"
                    autoComplete="off"
                  />
                </div>
                <div>
                  <Label htmlFor="dc-zip">Postleitzahl</Label>
                  <Input
                    id="dc-zip"
                    value={zip}
                    onChange={e => setZip(e.target.value)}
                    placeholder="z. B. 12529"
                    className="mt-1.5 h-12 text-base"
                    inputMode="numeric"
                    autoComplete="postal-code"
                  />
                </div>
                <div>
                  <Label htmlFor="dc-email">E-Mail-Adresse zur Verifizierung</Label>
                  <Input
                    id="dc-email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="ihre@email.de"
                    className="mt-1.5 h-12 text-base"
                    autoComplete="email"
                  />
                </div>

                {error && <p className="text-sm text-destructive font-medium">{error}</p>}

                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full h-14 text-base tracking-wide transition-transform duration-200 hover:scale-[1.015] active:scale-[0.99]"
                >
                  <Search className="w-4 h-4 mr-2" /> LIEFERSTATUS PRÜFEN
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="flex items-start gap-2 text-xs text-muted-foreground dc-fade dc-d3">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
            <p>Ihre Angaben werden ausschließlich zur Statusabfrage verwendet.</p>
          </div>
        </div>
      )}

      {mode === 'code' && (
        <Card className="border-primary/20 dc-reveal">
          <CardContent className="p-6 sm:p-8">
            <PortalCodeStep
              emailHint={emailHint}
              loading={loading}
              error={error}
              onSubmit={handleCode}
              onResend={requestCode}
              onBack={reset}
            />
          </CardContent>
        </Card>
      )}

      {mode === 'result' && result && (
        <div className="space-y-6">
          <DeliveryResult data={result} />
          <div className="text-center">
            <Button variant="outline" onClick={reset}>
              <RotateCcw className="w-4 h-4 mr-2" /> Neue Abfrage
            </Button>
          </div>
        </div>
      )}

      {mode === 'notfound' && (
        <div className="py-10 text-center dc-reveal">
          <h2 className="text-2xl font-semibold tracking-tight">Wir konnten den Auftrag nicht finden.</h2>
          <p className="text-muted-foreground mt-3 max-w-sm mx-auto">
            Bitte prüfen Sie Ihre Auftragsnummer und versuchen Sie es erneut.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
            <Button onClick={reset}>
              <RotateCcw className="w-4 h-4 mr-2" /> Erneut versuchen
            </Button>
            <Button variant="outline" onClick={() => navigate('/portal')}>
              <LifeBuoy className="w-4 h-4 mr-2" /> Klassische Statusabfrage
            </Button>
          </div>
        </div>
      )}
    </BookingLayout>
  );
}
