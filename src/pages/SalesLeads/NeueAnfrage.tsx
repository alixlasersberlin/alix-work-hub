import { useEffect } from 'react';

const PREMIUM_BERATUNG_URL = 'https://ticket.alix-operation.de/beratung/premium';

/** Both internal inquiry-creation routes use the current public Premium form. */
export default function NeueAnfrage() {
  useEffect(() => {
    window.location.replace(PREMIUM_BERATUNG_URL);
  }, []);

  return (
    <div className="p-6" role="status">
      <p>Sie werden zur aktuellen ALIX Premium-Beratung weitergeleitet.</p>
      <a className="underline" href={PREMIUM_BERATUNG_URL}>Premium-Beratung öffnen</a>
    </div>
  );
}
