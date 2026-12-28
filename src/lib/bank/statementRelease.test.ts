import { describe, it, expect } from 'vitest';
import { collectImportHeld } from '../../../supabase/functions/_shared/bank-import-review';
import { canRelease } from '../../../supabase/functions/bank-single-review/rules';

describe('Freigabe eines Kontoauszugs – nur von Hand', () => {
  it('nächtlicher Inkasso-Abgleich bucht weder aus Auszügen in Prüfung noch aus von Hand freigegebenen', () => {
    expect(collectImportHeld({ bank_import_id: 'i', import: { status: 'pruefung_erforderlich' } })).toBe(true);
    expect(collectImportHeld({ bank_import_id: 'i', import: { status: 'freigegeben_manuell' } })).toBe(true);
    expect(collectImportHeld({ bank_import_id: 'i', import: null })).toBe(true);
    expect(collectImportHeld({ bank_import_id: 'i', import: { status: 'verarbeitet' } })).toBe(false);
    expect(collectImportHeld({ bank_import_id: null })).toBe(false);
  });

  it('Freigabe verlangt Auszug in Prüfung, abgelegtes Original und Begründung', () => {
    const ok = { status: 'pruefung_erforderlich', file_path: 'EU/a/x.csv' };
    expect(canRelease(ok, 'Mit Original abgeglichen')).toBe(true);
    expect(canRelease({ ...ok, file_path: null }, 'Mit Original abgeglichen')).toBe(false);
    expect(canRelease(ok, 'zu kurz ')).toBe(false);
    expect(canRelease({ ...ok, status: 'verarbeitet' }, 'Mit Original abgeglichen')).toBe(false);
    expect(canRelease({ ...ok, status: 'freigegeben_manuell' }, 'Mit Original abgeglichen')).toBe(false);
  });
});
