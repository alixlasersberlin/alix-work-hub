import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { PDFDocument } from 'pdf-lib';
const { resolveRequest, invoke } = vi.hoisted(() => ({ resolveRequest: vi.fn(), invoke: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => {
  const query = { select: () => query, eq: () => query, order: () => query, limit: () => query, maybeSingle: resolveRequest };
  return { supabase: { from: () => query, functions: { invoke } } };
});
import { loadSignedOfferDocument } from './signed-offer-document';
describe('Unterzeichnetes Angebotsdokument', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('Blob', NodeBlob); });
  it('lädt das PDF des zugänglichen unterzeichneten Vorgangs über den bestehenden geschützten Abruf', async () => {
    resolveRequest.mockResolvedValue({ data: { id: 'request-4713' }, error: null });
    const original = await PDFDocument.create();
    original.addPage([400, 600]);
    const terms = await PDFDocument.create();
    terms.addPage([595, 842]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new Uint8Array(await terms.save()).buffer }));
    const pdf = new Blob([new Uint8Array(await original.save()).buffer], { type: 'application/pdf' });
    invoke.mockResolvedValue({ data: pdf, error: null });
    const result = await loadSignedOfferDocument('ANG-2026-04713');
    const merged = await PDFDocument.load(new Uint8Array(await result.arrayBuffer()));
    expect(merged.getPageCount()).toBe(2);
    expect(merged.getPage(0).getWidth()).toBe(400);
    expect(merged.getPage(1).getWidth()).toBe(595);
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