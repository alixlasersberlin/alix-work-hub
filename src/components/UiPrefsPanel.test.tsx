import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { setSidebarCollapsed } = vi.hoisted(() => ({ setSidebarCollapsed: vi.fn() }));
vi.mock('@/hooks/useUiPrefs', () => ({
  useUiPrefs: () => ({ menuScale: 1, sidebarCollapsed: false, sidebarAutoCollapse: true,
    setMenuScale: vi.fn(), setSidebarCollapsed }),
}));
vi.mock('@/components/MenuScaleControl', () => ({ default: () => null }));
import UiPrefsPanel from './UiPrefsPanel';

describe('Menu changes require explicit clicks', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);
  it('does not change the menu on mouse entry or exit', () => {
    render(<UiPrefsPanel />);
    const toggle = screen.getByRole('switch');
    fireEvent.mouseEnter(toggle);
    fireEvent.mouseLeave(toggle);
    expect(setSidebarCollapsed).not.toHaveBeenCalled();
    expect(screen.getAllByRole('switch')).toHaveLength(1);
  });
  it('keeps the manual collapse switch usable with legacy auto-collapse enabled', () => {
    render(<UiPrefsPanel />);
    fireEvent.click(screen.getByRole('switch'));
    expect(setSidebarCollapsed).toHaveBeenCalledExactlyOnceWith(true);
  });
});