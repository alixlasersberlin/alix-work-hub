import { describe, it, expect } from 'vitest';
import { securityAccepted, stepPassed } from './phOneClickPilot';

describe('one-click DE pilot', () => {
  it('requires complete, deduplicated security acceptance without blockers', () => {
    expect(securityAccepted({ scanStatus: 'complete', deduplicationComplete: true, blockers: 0 })).toBe(true);
    expect(securityAccepted({ scanStatus: 'incomplete', deduplicationComplete: true, blockers: 0 })).toBe(false);
    expect(securityAccepted({ scanStatus: 'complete', deduplicationComplete: false, blockers: 0 })).toBe(false);
    expect(securityAccepted({ scanStatus: 'complete', deduplicationComplete: true, blockers: 1 })).toBe(false);
    expect(securityAccepted(null)).toBe(false);
  });
  it('a step passes only when passed and every check passed', () => {
    expect(stepPassed({ passed: true, checks: [{ passed: true }] })).toBe(true);
    expect(stepPassed({ passed: true, checks: [{ passed: true }, { passed: false }] })).toBe(false);
    expect(stepPassed({ passed: false })).toBe(false);
    expect(stepPassed(null)).toBe(false);
  });
});
