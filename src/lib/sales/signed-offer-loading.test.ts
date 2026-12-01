import { beforeEach, describe, expect, it, vi } from 'vitest';

const { range, filters } = vi.hoisted(() => ({ range: vi.fn(), filters: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ select: () => ({ or: (value: string) => {
    filters(value);
    return { order: () => ({ order: () => ({ range }) }) };
  } }) }) },
}));
import { listSignedOffers } from '@/lib/offers-store';

describe('Vollständige Übersicht unterzeichneter Angebote', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it('lädt auch unterschriebene Angebote jenseits der 1000-Zeilen-Grenze', async () => {
    range.mockImplementation((start: number, end: number) => Promise.resolve({
      data: Array.from({ length: Math.min(end + 1, 1001) - start }, (_, i) => ({
        offer_number: `ANG-${start + i}`, status: 'signed', signed_at: '2026-12-01T02:00:00Z',
      })), error: null,
    }));
    const result = await listSignedOffers();
    expect(result).toHaveLength(1001);
    expect(result[1000].offerNumber).toBe('ANG-1000');
    expect(filters).toHaveBeenCalledWith('status.in.(signed,order),signed_at.not.is.null');
    expect(range).toHaveBeenLastCalledWith(1000, 1249);
  });
  it('zeigt Ladefehler statt einer scheinbar leeren oder unvollständigen Übersicht', async () => {
    range.mockResolvedValue({ data: null, error: new Error('Access denied') });
    await expect(listSignedOffers()).rejects.toThrow('Access denied');
  });
});