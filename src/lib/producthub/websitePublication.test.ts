import { describe, expect, it } from 'vitest';
import { websitePublication } from './websitePublication';

describe('Veröffentlichen ist die Freigabe', () => {
  it('setzt Masterstatus, gewählte Webseite und Freigabe gemeinsam ohne weitere Fachprüfung', () => {
    expect(websitePublication(['de', 'beautyco'], true)).toEqual({
      product: { status: 'published', active_de: true }, custom: { beautyco: true },
      channel: { hold: false, status: 'published', publish_state: 'published', has_pending_changes: true },
    });
  });
  it('verändert keine nicht ausgewählte Webseite und keinen Commerce-Schalter', () => {
    expect(websitePublication(['beautyco'], true).product).toEqual({ status: 'published' });
    expect(websitePublication(['beautyco'], true).custom).toEqual({ beautyco: true });
  });
  it('lehnt fehlende Berechtigung ab', () => {
    expect(() => websitePublication(['beautyco'], false)).toThrow('Nur der Super Admin');
  });
  it('lässt ausgeschlossene Kanäle und eine leere Auswahl nicht zu', () => {
    for (const codes of [[], ['us'], ['usa'], ['commerce']]) {
      expect(() => websitePublication(codes, true)).toThrow('unterstützte Webseite');
    }
  });
});