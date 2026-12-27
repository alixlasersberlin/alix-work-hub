import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { fmtDate, fmtMoney } from '@/lib/last-offer/rules';

async function call(body: Record<string, unknown>) {
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/last-offer-public`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Dieser Link ist nicht mehr gültig.');
  return data;
}


/** Kundenansicht des Sonderangebots über geschützten, befristeten Link. Keine Anmeldung, keine internen Daten. */
export default function LastOfferPublic() {
  const { token } = useParams();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex,nofollow'; document.head.appendChild(meta);
    call({ action: 'view', token }).then(setData).catch((e) => setError(e.message));
    return () => { meta.remove(); };
  }, [token]);

  const respond = async (decision: 'interest' | 'decline') => {
    setBusy(true);
    try { const r = await call({ action: 'respond', token, decision }); setMessage(r.message); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-lg rounded-xl border border-border bg-card p-6 shadow-lg">
        {!data && !error && <Loader2 className="mx-auto h-6 w-6 animate-spin" />}
        {error && <p className="text-center text-sm">{error}</p>}
        {data && (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-semibold tracking-widest text-primary">LETZTES SONDERANGEBOT – EXKLUSIVER SONDERPREIS</p>
              <h1 className="mt-1 text-xl font-semibold">{data.customer_name}</h1>
              <p className="text-sm text-muted-foreground">{data.lo_number} · zu Angebot {data.original_offer_number}{data.is_test ? ' · TEST' : ''}</p>
            </div>
            <ul className="text-sm">{(data.lines ?? []).map((l: any, i: number) => <li key={i}>{l.quantity}× {l.name}</li>)}</ul>
            <dl className="grid grid-cols-2 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Bisheriger Preis</dt><dd className="text-right line-through">{fmtMoney(data.old_gross, data.currency)}</dd>
              <dt className="font-medium">Ihr Sonderpreis (brutto)</dt><dd className="text-right text-lg font-semibold">{fmtMoney(data.new_gross, data.currency)}</dd>
              <dt className="text-muted-foreground">Ihre Ersparnis</dt><dd className="text-right">{fmtMoney(data.savings_gross, data.currency)}</dd>
              <dt className="text-muted-foreground">Gültig bis</dt><dd className="text-right">{fmtDate(data.valid_until)}</dd>
            </dl>
            {data.pdf_url && <Button variant="outline" className="w-full" asChild><a href={data.pdf_url} target="_blank" rel="noopener noreferrer">Sonderangebot als PDF öffnen</a></Button>}
            {message ? <p className="rounded-md bg-muted p-3 text-center text-sm">{message}</p>
              : data.closed ? <p className="text-center text-sm text-muted-foreground">Dieser Vorgang ist abgeschlossen.</p>
              : data.expired ? <p className="text-center text-sm text-muted-foreground">Dieses Sonderangebot ist abgelaufen. Bitte sprechen Sie uns an.</p>
              : data.responded ? <p className="text-center text-sm text-muted-foreground">Vielen Dank – Ihre Rückmeldung liegt uns vor.</p> : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button disabled={busy} onClick={() => respond('interest')}>Ich möchte das Angebot annehmen</Button>
                  <Button disabled={busy} variant="ghost" onClick={() => respond('decline')}>Kein Interesse</Button>
                </div>
              )}
            {!message && <p className="text-center text-[11px]"><button type="button" className="text-muted-foreground underline" disabled={busy} onClick={async () => { setBusy(true); try { const r = await call({ action: 'optout', token }); setMessage(r.message); } catch (e: any) { setError(e.message); } setBusy(false); }}>Keine weiteren Angebote auf diesem Weg erhalten</button></p>}
            <p className="text-center text-[11px] text-muted-foreground">Alle übrigen Bedingungen Ihres Angebots bleiben unverändert. Der Vertrag kommt erst mit Ihrer Unterschrift zustande.</p>
          </div>
        )}
      </div>
    </main>
  );
}
