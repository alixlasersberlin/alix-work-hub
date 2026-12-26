import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const state = { locked: true };
vi.mock('@/lib/mobil/security', () => ({
  hasBiometric: () => false,
  hasPin: () => true,
  lockRequired: () => state.locked,
  markActivity: () => {},
  unlockWithBiometric: async () => false,
  verifyPin: async () => false,
}));

import AppLockGate from '@/components/mobil/AppLockGate';

describe('AppLockGate', () => {
  it('rendert geschützte Inhalte im gesperrten Zustand gar nicht', () => {
    state.locked = true;
    render(<AppLockGate><div>Vertrauliche Arbeitsliste</div></AppLockGate>);
    expect(screen.getByText('ALIXWORK gesperrt')).toBeTruthy();
    expect(screen.queryByText('Vertrauliche Arbeitsliste')).toBeNull();
  });
  it('zeigt Inhalte im entsperrten Zustand', () => {
    state.locked = false;
    render(<AppLockGate><div>Vertrauliche Arbeitsliste</div></AppLockGate>);
    expect(screen.getByText('Vertrauliche Arbeitsliste')).toBeTruthy();
  });
});
