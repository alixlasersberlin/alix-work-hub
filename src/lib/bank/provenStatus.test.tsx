import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { provenStatus, STALE_MATCH_NOTE } from './paymentScope';
import BankStatusBadge from '@/components/bank/BankStatusBadge';

const idle = { loading: false, failed: false, blocked: null as string | null, matches: [] as any[] };
const low = [8, 8, 6].map(s => ({ matching_score: s, review: null }));

describe('Statuskopf der Buchungsdetails', () => {
  it('zeigt für einen gespeicherten 100-%-Treffer ohne belegten Kandidaten Einzelprüfung ohne alten Score', () => {
    const head = provenStatus({ status: 'sicher', matching_score: 100 }, { ...idle, matches: low });
    expect(head).toEqual({ status: 'einzelpruefung', note: STALE_MATCH_NOTE });
  });

  it('stellt niedrige oder mehrdeutige Kandidaten nie als sicher dar', () => {
    expect(provenStatus({ status: 'vorschlag', matching_score: 80 }, { ...idle, matches: low }).status).toBe('einzelpruefung');
    const tie = [{ matching_score: 96, review: null }, { matching_score: 96, review: null }];
    expect(provenStatus({ status: 'sicher', matching_score: 96 }, { ...idle, matches: tie })).toEqual({ status: 'vorschlag', score: 96 });
  });

  it('wertet Kandidaten ohne belegte Gesellschaft nicht', () => {
    const m = [{ matching_score: 100, review: 'Gesellschaft der Rechnung ist nicht belegt – Einzelprüfung.' }, ...low];
    expect(provenStatus({ status: 'sicher', matching_score: 100 }, { ...idle, matches: m }).status).toBe('einzelpruefung');
  });

  it('zeigt für den alten 96-%-Treffer eines Ausgangs Einzelprüfung mit Grund', () => {
    const head = provenStatus({ status: 'sicher', matching_score: 96 }, { ...idle, blocked: 'Zahlungsausgang – keine Kundenzahlung.', matches: [{ matching_score: 96, review: null }] });
    expect(head).toEqual({ status: 'einzelpruefung', note: 'Zahlungsausgang – keine Kundenzahlung.' });
  });

  it('zeigt Einzelprüfung, solange die Prüfung lädt oder fehlgeschlagen ist', () => {
    const good = [{ matching_score: 100, review: null }];
    expect(provenStatus({ status: 'sicher', matching_score: 100 }, { ...idle, loading: true, matches: good }).status).toBe('einzelpruefung');
    expect(provenStatus({ status: 'sicher', matching_score: 100 }, { ...idle, failed: true, matches: good }).status).toBe('einzelpruefung');
  });

  it('lässt einen weiterhin belegten sicheren Treffer sicher – mit dem aktuellen Score', () => {
    const m = [{ matching_score: 97, review: null }, { matching_score: 30, review: null }];
    expect(provenStatus({ status: 'sicher', matching_score: 100 }, { ...idle, matches: m })).toEqual({ status: 'sicher', score: 97 });
    expect(provenStatus({ status: 'verbucht', matching_score: 100 }, idle).status).toBe('verbucht');
  });

  it('nennt in Text, Tooltip und Vorlesetext der Einzelprüfung keinen alten Score', () => {
    const { container } = render(<BankStatusBadge status="einzelpruefung" score={100} />);
    const el = container.firstElementChild as HTMLElement;
    for (const text of [el.textContent, el.getAttribute('title'), el.getAttribute('aria-label')]) {
      expect(text).toContain('Einzelprüfung');
      expect(text).not.toMatch(/100|%/);
    }
    const ok = render(<BankStatusBadge status="sicher" score={97} />).container.firstElementChild as HTMLElement;
    expect(ok.getAttribute('title')).toBe('97 % Übereinstimmung');
  });
});
