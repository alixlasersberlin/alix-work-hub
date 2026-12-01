import { beforeEach, describe, expect, it, vi } from 'vitest';
const { resolveRequest, invoke } = vi.hoisted(() => ({ resolveRequest: vi.fn(), invoke: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => {
  const query = { select: () => query, eq: () => query, order: () => query, limit: () => query, maybeSingle: resolveRequest };
  return { supabase: { from: () => query, functions: { invoke } } };
});
import { loadSignedOfferDocument } from './signed-offer-document';
describe('Unterzeichnetes Angebotsdokument', () => {
  beforeEach(() => vi.clearAllMocks());
  it('lädt das PDF des zugänglichen unterzeichneten Vorgangs über den bestehenden geschützten Abruf', async () => {
    resolveRequest.mockResolvedValue({ data: { id: 'request-4713' }, error: null });
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    invoke.mockResolvedValue({ data: pdf, error: null });
    expect(await loadSignedOfferDocument('ANG-2026-04713')).toBe(pdf);
    expect(invoke).toHaveBeenCalledWith('alix-sign-pdf?request_id=request-4713', { method: 'GET' });
  });
  it('ruft ohne zugänglichen Signaturvorgang kein PDF ab', async () => {
    resolveRequest.mockResolvedValue({ data: null, error: null });
    await expect(loadSignedOfferDocument('ANG-2026-04713')).rejects.toThrow('kein zugängliches');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('weist leere oder nicht als PDF gelieferte Dateien zurück', async () => {
    resolveRequest.mockResolvedValue({ data: { id: 'request-4713' }, error: null });
    invoke.mockResolvedValue({ data: new Blob(['error'], { type: 'text/html' }), error: null });
    await expect(loadSignedOfferDocument('ANG-2026-04713')).rejects.toThrow('nicht verfügbar');
  });
});