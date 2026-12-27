import { describe, expect, it } from 'vitest';
import {
  ageDays, channelGate, csvCell, isOpenOffer, linkToken, parseLinkToken, priceOffer, renderTemplate, resendKind,
  testProviderOutcome, toCsv, twilioKind, twilioSignature, validLinkToken, validTwilioSignature, normPhone, normEmail,
} from './rules';

const line = (rate: number, tax = 19, extra: Record<string, unknown> = {}) => ({ id: `l${rate}`, name: `Gerät ${rate}`, quantity: 1, rate, tax_percentage: tax, ...extra });

describe('Preis des Sonderangebots', () => {
  it('zieht 10 % vom bisherigen Nettopreis ab und rechnet die Steuer neu', () => {
    const r = priceOffer({ priceMode: 'gross', lines: [line(11900)] }, { mode: 'pct', value: 10 });
    expect(r).toMatchObject({ ok: true, oldNet: 10000, oldTax: 1900, oldGross: 11900, newNet: 9000, newTax: 1710, newGross: 10710, savingsGross: 1190, extraDiscountNet: 1000 });
  });
  it('rechnet den Zusatzrabatt auf den Preis nach vorhandenen Rabatten', () => {
    // 16.900 brutto, 5.900 Rabatt vorhanden → 11.000 brutto bisher
    const r = priceOffer({ priceMode: 'gross', lines: [line(16900)], paymentDiscount: 5900 }, { mode: 'pct', value: 5 });
    expect(r).toMatchObject({ ok: true, oldGross: 11000, existingDiscountGross: 5900, newGross: 10450, savingsGross: 550 });
  });
  it('berücksichtigt Positionsrabatte und Netto-Angebote', () => {
    const r = priceOffer({ priceMode: 'net', lines: [line(1000, 19, { discount_mode: 'pct', discount_value: 10 })] }, { mode: 'eur', value: 100 });
    expect(r).toMatchObject({ ok: true, oldNet: 900, oldGross: 1071, newNet: 800, newTax: 152, newGross: 952, existingDiscountGross: 119 });
  });
  it('rechnet gemischte Steuersätze je Position', () => {
    const r = priceOffer({ priceMode: 'net', lines: [line(1000, 19), line(500, 0)] }, { mode: 'pct', value: 20 });
    expect(r).toMatchObject({ ok: true, oldNet: 1500, oldTax: 190, newNet: 1200, newTax: 152, newGross: 1352 });
  });
  it('setzt einen manuellen Brutto-Endpreis exakt', () => {
    const r = priceOffer({ priceMode: 'gross', lines: [line(11900)] }, { mode: 'final', value: 9999, basis: 'gross' });
    expect(r).toMatchObject({ ok: true, newGross: 9999, savingsGross: 1901 });
    if (r.ok) expect(r.newNet + r.newTax).toBeCloseTo(9999, 2);
  });
  it('erlaubt individuelle Rabatte je Position', () => {
    const r = priceOffer({ priceMode: 'net', lines: [line(1000), line(500)] }, { mode: 'none', lineOverrides: { l500: { mode: 'pct', value: 50 } } });
    expect(r).toMatchObject({ ok: true, oldNet: 1500, newNet: 1250, extraDiscountNet: 250 });
    if (r.ok) expect(r.lines.map((l) => l.newNet)).toEqual([1000, 250]);
  });
  it('führt CHF als Währung weiter', () => {
    const r = priceOffer({ priceMode: 'net', currency: 'CHF', lines: [line(1000, 8.1)] }, { mode: 'pct', value: 10 });
    expect(r).toMatchObject({ ok: true, currency: 'CHF', newNet: 900, newTax: 72.9, newGross: 972.9 });
  });
  it.each([
    [{ mode: 'pct', value: 0 }], [{ mode: 'pct', value: 100 }], [{ mode: 'pct', value: -5 }],
    [{ mode: 'eur', value: 10000 }], [{ mode: 'eur', value: 20000 }], [{ mode: 'final', value: 20000, basis: 'gross' }],
    [{ mode: 'final', value: 0, basis: 'net' }], [{ mode: 'none' }], [{ mode: 'none', lineOverrides: { x: { mode: 'pct', value: 5 } } }],
    [{ mode: 'none', lineOverrides: { l11900: { mode: 'eur', value: 99999 } } }], [{ mode: 'quatsch', value: 5 }],
  ])('lehnt unzulässige Rabatte ab: %j', (spec) => {
    expect(priceOffer({ priceMode: 'gross', lines: [line(11900)] }, spec as never).ok).toBe(false);
  });
  it('lehnt Angebote ohne Preis, ohne Positionen oder mit unplausiblem Steuersatz ab', () => {
    expect(priceOffer({ lines: [] }, { mode: 'pct', value: 5 }).ok).toBe(false);
    expect(priceOffer({ lines: [line(0)] }, { mode: 'pct', value: 5 }).ok).toBe(false);
    expect(priceOffer({ lines: [line(1000, 180)] }, { mode: 'pct', value: 5 }).ok).toBe(false);
  });
});

describe('Auswahl offener Angebote', () => {
  it('zeigt nur offene Angebote', () => {
    expect(isOpenOffer({ status: 'draft' })).toBe(true);
    expect(isOpenOffer({ status: 'draft' }, 'inaktiv')).toBe(true);
    expect(isOpenOffer({ status: 'order' })).toBe(false);
    expect(isOpenOffer({ status: 'signed' })).toBe(false);
    expect(isOpenOffer({ status: 'draft', accepted_at: '2026-01-01' })).toBe(false);
    expect(isOpenOffer({ status: 'draft', declined_at: '2026-01-01' })).toBe(false);
    expect(isOpenOffer({ status: 'draft' }, 'storniert')).toBe(false);
    expect(isOpenOffer({ status: 'draft' }, 'gewonnen')).toBe(false);
  });
  it('berechnet das Alter in Tagen', () => {
    expect(ageDays('2026-12-20', new Date(2026, 11, 27))).toBe(7);
    expect(ageDays('2026-12-27', new Date(2026, 11, 27))).toBe(0);
  });
});

describe('Kanalprüfung', () => {
  const ok = { channel: 'email' as const, isTest: false, liveEnabled: true, recipient: 'a@b.de', hasPermission: true, optedOut: false, providerConfigured: true };
  it('gibt nur vollständig geprüfte Kanäle frei', () => {
    expect(channelGate(ok).ok).toBe(true);
    expect(channelGate({ ...ok, hasPermission: false }).ok).toBe(false);
    expect(channelGate({ ...ok, optedOut: true }).ok).toBe(false);
    expect(channelGate({ ...ok, recipient: null }).ok).toBe(false);
    expect(channelGate({ ...ok, providerConfigured: false }).ok).toBe(false);
    expect(channelGate({ ...ok, liveEnabled: false }).ok).toBe(false);
    expect(channelGate({ ...ok, withPdf: true, hasPdf: false }).ok).toBe(false);
  });
  it('sperrt WhatsApp ohne genehmigte Vorlage und ohne Servicefenster', () => {
    const wa = { ...ok, channel: 'whatsapp' as const, recipient: '+491700000000' };
    expect(channelGate(wa).ok).toBe(false);
    expect(channelGate({ ...wa, waTemplateApproved: true })).toEqual({ ok: true, via: 'template' });
    expect(channelGate({ ...wa, waServiceWindow: true })).toEqual({ ok: true, via: 'window' });
  });
  it('verlangt auch im Testmodus Nachweis und beachtet Widerspruch, braucht aber keinen Anbieter', () => {
    const t = { ...ok, isTest: true, liveEnabled: false, providerConfigured: false };
    expect(channelGate(t).ok).toBe(true);
    expect(channelGate({ ...t, hasPermission: false }).ok).toBe(false);
    expect(channelGate({ ...t, optedOut: true }).ok).toBe(false);
  });
  it('normalisiert Empfänger streng', () => {
    expect(normPhone('0170 1234567')).toBe('+491701234567');
    expect(normPhone('abc')).toBeNull();
    expect(normEmail(' A@B.de ')).toBe('a@b.de');
    expect(normEmail('a@b')).toBeNull();
  });
  it('entscheidet Testergebnisse nur aus dem künstlichen Empfänger', () => {
    expect(testProviderOutcome('ok@example.invalid')).toBe('accepted');
    expect(testProviderOutcome('fail@example.invalid')).toBe('failed');
    expect(testProviderOutcome('unknown@example.invalid')).toBe('unknown');
  });
});

describe('Texte', () => {
  const vars = { kunde: 'Studio A', produkt: 'Gerät', alter_preis: '100,00 €', rabatt: '10 %', neuer_preis: '90,00 €', ersparnis: '10,00 €', gueltig_bis: '01.01.2027', link: 'https://x/y', nummer: 'LSO-1', original: 'ANG-1' };
  it('setzt Platzhalter ein und lehnt unbekannte ab', () => {
    expect(renderTemplate('Hallo {{kunde}}, {{ neuer_preis }} statt {{alter_preis}}', vars)).toEqual({ ok: true, text: 'Hallo Studio A, 90,00 € statt 100,00 €' });
    expect(renderTemplate('{{geheim}}', vars).ok).toBe(false);
    expect(renderTemplate('{{kunde', vars).ok).toBe(false);
    expect(renderTemplate('  ', vars).ok).toBe(false);
  });
});

describe('Export', () => {
  it('entschärft Formeln und erzeugt Excel-taugliches CSV', () => {
    expect(csvCell('=SUMME(A1)')).toBe('"\'=SUMME(A1)"');
    expect(csvCell('+49170')).toBe('"\'+49170"');
    expect(csvCell('@x')).toBe('"\'@x"');
    expect(csvCell('-12,50')).toBe('"-12,50"');
    expect(csvCell('a"b')).toBe('"a""b"');
    const csv = toCsv(['A', 'B'], [['x', 1]]);
    expect(csv.startsWith('\uFEFF"A";"B"\r\n"x";"1"\r\n')).toBe(true);
  });
});

describe('Signaturen', () => {
  const secret = 'x'.repeat(40);
  const id = '11111111-2222-3333-4444-555555555555';
  it('prüft Kundenlinks und macht sie widerrufbar', async () => {
    const t = await linkToken(secret, id, 'n1');
    expect(parseLinkToken(t)?.id).toBe(id);
    expect(await validLinkToken(secret, t, 'n1')).toBe(true);
    expect(await validLinkToken(secret, t, 'n2')).toBe(false);
    expect(await validLinkToken('y'.repeat(40), t, 'n1')).toBe(false);
    expect(await validLinkToken(secret, t.slice(0, -1) + '0', 'n1')).toBe(t.endsWith('0'));
    expect(parseLinkToken('abc')).toBeNull();
  });
  it('prüft die Twilio-Signatur (Referenzwert aus der Twilio-Dokumentation)', async () => {
    const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
    const params = { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' };
    expect(await twilioSignature('12345', url, params)).toBe('0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
    expect(await validTwilioSignature('12345', url, params, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=')).toBe(true);
    expect(await validTwilioSignature('12345', url, { ...params, Digits: '9' }, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=')).toBe(false);
    expect(await validTwilioSignature('', url, params, 'x')).toBe(false);
  });
  it('ordnet Anbieterereignisse zu', () => {
    expect(twilioKind('delivered')).toBe('delivered');
    expect(twilioKind('undelivered')).toBe('failed');
    expect(twilioKind('queued')).toBeNull();
    expect(resendKind('email.opened')).toBe('opened');
    expect(resendKind('email.bounced')).toBe('failed');
    expect(resendKind('email.sent')).toBeNull();
  });
});
