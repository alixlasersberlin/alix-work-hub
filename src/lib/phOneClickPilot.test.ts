import { describe, it, expect } from 'vitest';
import { backupProofFresh, stepPassed } from './phOneClickPilot';

describe('one-click pilot', () => {
  it('reuses a backup proof only when it passed and is younger than 6 hours', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(backupProofFresh({ passed: true, at: '2026-11-29T07:00:00Z' }, now)).toBe(true);
    expect(backupProofFresh({ passed: true, at: '2026-11-29T05:59:59Z' }, now)).toBe(false);
    expect(backupProofFresh({ passed: false, at: '2026-11-29T11:00:00Z' }, now)).toBe(false);
    expect(backupProofFresh(null, now)).toBe(false);
  });
  it('a step passes only when passed and every check passed', () => {
    expect(stepPassed({ passed: true, checks: [{ passed: true }] })).toBe(true);
    expect(stepPassed({ passed: true, checks: [{ passed: true }, { passed: false }] })).toBe(false);
    expect(stepPassed({ passed: false })).toBe(false);
    expect(stepPassed(null)).toBe(false);
  });
});
