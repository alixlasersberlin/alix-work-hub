import { describe, expect, it } from 'vitest';
import { hetznerSummary, locationLabel, type BackupHealth } from './hetzner';

const now = new Date('2026-12-29T12:00:00Z');
const base: BackupHealth = { last_verified_at: '2026-12-29T02:00:00Z', last_restore: { run_id: 'r', status: 'passed', finished_at: '2026-12-29T03:00:00Z' }, active: null, alerts: [], level: 'ok' };

describe('Hetzner-Sicherung: Anzeige', () => {
  it('ist nur mit geprüftem Lauf innerhalb von 24 Stunden grün', () => {
    expect(hetznerSummary(base, now).tone).toBe('ok');
    expect(hetznerSummary({ ...base, last_verified_at: '2026-12-28T11:59:00Z' }, now).tone).toBe('critical');
    expect(hetznerSummary({ ...base, last_verified_at: null }, now).tone).toBe('critical');
  });
  it('warnt bei offener Meldung auch mit frischem Lauf', () => {
    const s = hetznerSummary({ ...base, level: 'critical', alerts: [{ kind: 'restore_failed', message: 'Wiederherstellungstest nicht bestanden', created_at: now.toISOString() }] }, now);
    expect(s.tone).toBe('critical');
    expect(s.lines).toContain('Wiederherstellungstest nicht bestanden');
  });
  it('ein laufender Lauf gilt nicht als Erfolg', () => {
    const active = { id: 'a', status: 'copying', started_at: now.toISOString(), last_progress_at: now.toISOString(), items_total: 100, items_done: 40, items_failed: 0 };
    expect(hetznerSummary({ ...base, active }, now).tone).toBe('running');
    expect(hetznerSummary({ ...base, last_verified_at: null, active }, now).tone).toBe('critical');
  });
  it('unlesbarer Stand ist nie grün', () => {
    expect(hetznerSummary(null, now).tone).toBe('unknown');
  });
  it('alter Hetzner-Vermerk gilt als ungeprüft', () => {
    expect(locationLabel('hetzner_s3:alix-backups')).toBe('Hetzner (ungeprüft, altes Verfahren)');
    expect(locationLabel('supabase_storage:backups (hetzner sync partial)')).toBe('Privater Speicher (Hetzner-Kopie unvollständig)');
    expect(locationLabel('supabase_storage:backups')).toBe('Privater Speicher');
    expect(locationLabel(null)).toBe('–');
  });
});
