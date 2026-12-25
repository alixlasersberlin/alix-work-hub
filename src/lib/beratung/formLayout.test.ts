import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { defaultLayout, normalizeLayout, visibleSequence, stepDefs } from './formLayout';
describe('Premium-Kapitel ohne Änderung der Standardberatung', () => {
  it('hat die gewünschte Defaultreihenfolge mit eigener Nachrichten-ID 5', () => {
    expect(defaultLayout('premium').order).toEqual([2,3,1,5,4]); expect(stepDefs('premium').filter(s => s.id === 5)).toHaveLength(1);
  });
  it('ergänzt alte gespeicherte Reihenfolgen nach Profil, Abschluss zuletzt', () => {
    expect(normalizeLayout('premium', { order: [2,3,1,4] }).order).toEqual([2,3,1,5,4]);
    expect(normalizeLayout('premium', { order: [1,2,3,4] }).order).toEqual([1,5,2,3,4]);
  });
  it('erhält explizite neue Reihenfolgen, Overrides und eindeutige IDs', () => {
    const raw = {order:[2,5,3,1,4], steps:{'5':{title:'Eigener Titel'}},options:{consultation:{hidden:['Studio Beratung']}}};
    expect(normalizeLayout('premium',raw)).toMatchObject(raw);
    expect(normalizeLayout('premium',{order:[4,2,2,3,1,5]}).order).toEqual([2,3,1,5,4]);
  });
  it('normalisiert auch direkte Laufzeitlayouts; Pflichtkapitel nicht ausblendbar', () => {
    expect(visibleSequence('premium',{order:[2,3,1,4],steps:{'5':{hidden:true}}})).toEqual([2,3,1,5,4]);
  });
  it('Standardreihenfolge, Schlusskapitel und optionale Schritte bleiben unverändert', () => {
    expect(defaultLayout('standard').order).toEqual([1,2,3,4,5,6,7,8,9,10,11,12,13]);
    expect(visibleSequence('standard',{order:[12,1,2,13],steps:{'2':{hidden:true}}})).toEqual([1,12,13]);
  });
});
