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
  const ok = { channel: 'email' as const, isTest: false, liveEnabled: true, channelLive: true, recipient: 'a@b.de', hasPermission: true, optedOut: false, providerConfigured: true };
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

import { AT_BLOCK_REASON, baseTotals, buildReadiness, contractSnapshot, extractLoRef, isStopWord, mailRefIds, tenantBlock, twilioAddress, waTemplateText, WA_TEMPLATE_BODY, type ReadinessFacts } from './rules';

describe('Abmeldung und Zuordnung von Antworten', () => {
  it('erkennt nur die alleinstehende Abmeldung als STOP', () => {
    for (const t of ['STOP', ' stop. ', 'Stopp!', 'abmelden', 'UNSUBSCRIBE', 'Keine Werbung']) expect(isStopWord(t)).toBe(true);
    for (const t of ['Bitte nicht stoppen', 'Stop, ich nehme das Angebot an', '', 'Ja gerne']) expect(isStopWord(t)).toBe(false);
  });
  it('liest die Sonderangebotsnummer und Bezugskennungen', () => {
    expect(extractLoRef('AW: Ihr Angebot [lso-2026-00012] passt')).toBe('LSO-2026-00012');
    expect(extractLoRef('ANG-2026-00012')).toBeNull();
    expect(mailRefIds('<abc-123@resend.dev>', '<x@y> <abc-123@resend.dev>')).toEqual(expect.arrayContaining(['abc-123@resend.dev', 'abc-123', 'x@y', 'x']));
    expect(twilioAddress('whatsapp:+4915112345678')).toBe('+4915112345678');
    expect(twilioAddress('whatsapp:abc')).toBeNull();
  });
});

describe('Mandanten und Kanalfreigabe', () => {
  const live = { channel: 'sms' as const, isTest: false, liveEnabled: true, channelLive: true, tenantBlock: null, smsPrefixes: ['+49'], recipient: '+4915112345678', hasPermission: true, optedOut: false, providerConfigured: true };
  it('sperrt Alix Austria und Mandanten ohne Absenderkennung', () => {
    expect(tenantBlock('AT')).toBe(AT_BLOCK_REASON);
    expect(tenantBlock('MED')).toMatch(/keine Absenderkennung/);
    expect(tenantBlock(null)).toMatch(/keine Absenderkennung/);
    expect(tenantBlock('DE')).toBeNull();
    expect(channelGate({ ...live, tenantBlock: tenantBlock('AT') })).toEqual({ ok: false, reason: AT_BLOCK_REASON });
  });
  it('gibt einen Kanal nur mit eigener Freigabe frei', () => {
    expect(channelGate(live).ok).toBe(true);
    expect(channelGate({ ...live, channelLive: false }).ok).toBe(false);
    expect(channelGate({ ...live, channelLive: undefined }).ok).toBe(false);
    expect(channelGate({ ...live, liveEnabled: false }).ok).toBe(false);
  });
  it('sperrt SMS in nicht freigeschaltete Länder und nach Abmeldung', () => {
    expect(channelGate({ ...live, recipient: '+41791234567' })).toEqual({ ok: false, reason: 'Zielland ist für SMS beim Anbieter nicht freigeschaltet' });
    expect(channelGate({ ...live, optedOut: true }).ok).toBe(false);
  });
});

describe('Kanalbereitschaft (fail-closed)', () => {
  const now = '2026-12-27T10:00:00.000Z';
  const good: ReadinessFacts = {
    email: { keys: true, domain: 'alixwork.de', domainVerified: true, webhookEnabled: true, webhookSecretOk: true, webhookRejectsUnsigned: true, openTracking: false, receiving: false },
    sms: { configured: true, accountActive: true, sender: 'ALIXLASERS', inboundUrlOk: null, callbackAuth: true, prefixes: ['+49'] },
    whatsapp: { sender: '+15550000000', senderOnline: true, inboundUrlOk: true, template: { sid: 'HX1', name: 'v', status: 'approved', category: 'MARKETING' }, callbackAuth: true, marketingConsents: 0 },
    testRecipients: { email: 'a@alixwork.de', sms: '+4915100000000', whatsapp: '+4915100000000' },
    proofs: { email: { at: '2026-12-20T10:00:00.000Z', status: 'delivered' }, sms: { at: '2026-12-20T10:00:00.000Z', status: 'delivered' }, whatsapp: { at: '2026-12-20T10:00:00.000Z', status: 'read' } },
    now,
  };
  it('ist bereit, wenn alle blockierenden Punkte erfüllt sind – Hinweise blockieren nicht', () => {
    const r = buildReadiness(good);
    expect(r.email.ready).toBe(true); expect(r.sms.ready).toBe(true); expect(r.whatsapp.ready).toBe(true);
    expect(r.sms.checks.find((c) => c.key === 'read')).toMatchObject({ ok: false, blocking: false });
    expect(r.sms.checks.find((c) => c.key === 'reply')).toMatchObject({ ok: false, blocking: false });
    expect(r.email.checks.find((c) => c.key === 'open')).toMatchObject({ ok: true, blocking: false });
  });
  it('blockiert bei abgeschalteter Rückmeldeadresse, fehlender Vorlage und nicht prüfbaren Punkten', () => {
    expect(buildReadiness({ ...good, email: { ...good.email, webhookEnabled: false } }).email.ready).toBe(false);
    expect(buildReadiness({ ...good, email: { ...good.email, domainVerified: null } }).email.blockers[0]).toMatch(/nicht prüfbar/);
    expect(buildReadiness({ ...good, whatsapp: { ...good.whatsapp, template: null } }).whatsapp.ready).toBe(false);
    expect(buildReadiness({ ...good, whatsapp: { ...good.whatsapp, template: { sid: 'HX1', name: 'v', status: 'pending', category: 'MARKETING' } } }).whatsapp.ready).toBe(false);
    expect(buildReadiness({ ...good, whatsapp: { ...good.whatsapp, template: { sid: 'HX1', name: 'v', status: 'approved', category: 'UTILITY' } } }).whatsapp.ready).toBe(false);
    expect(buildReadiness({ ...good, sms: { ...good.sms, callbackAuth: null } }).sms.ready).toBe(false);
    expect(buildReadiness({ ...good, sms: { ...good.sms, sender: '+4915100000001', inboundUrlOk: false } }).sms.ready).toBe(false);
  });
  it('verlangt internen Testempfänger und frischen Zustellnachweis', () => {
    expect(buildReadiness({ ...good, testRecipients: {} }).sms.blockers.join(' ')).toMatch(/Testempfänger/);
    expect(buildReadiness({ ...good, proofs: {} }).email.ready).toBe(false);
    expect(buildReadiness({ ...good, proofs: { ...good.proofs, sms: { at: '2026-10-01T10:00:00.000Z', status: 'delivered' } } }).sms.ready).toBe(false);
    expect(buildReadiness({ ...good, proofs: { ...good.proofs, sms: { at: '2026-12-20T10:00:00.000Z', status: 'accepted' } } }).sms.ready).toBe(false);
  });
});

describe('Übernahme in den Vertragsabschluss', () => {
  const original = { offerNumber: 'ANG-1', status: 'signed', signedAt: 'x', approvalStatus: 'approved', priceMode: 'gross', lines: [{ id: 'a', name: 'Gerät', quantity: 1, rate: 29900, tax_percentage: 19 }], payment: { type: 'Direktkauf', discount: 500 }, customer: { id: 'c1' } };
  const p = priceOffer({ priceMode: 'gross', lines: original.lines, paymentDiscount: 500 }, { mode: 'pct', value: 15 });
  if (!p.ok) throw new Error('Preis');
  const lo = { id: 'lo1', lo_number: 'LSO-2026-00009', original_offer_number: 'ANG-1', new_net: p.newNet, new_gross: p.newGross, old_gross: p.oldGross, savings_gross: p.savingsGross, valid_until: '2027-01-02' };
  const ids = { offerNumber: 'ANG-2', caseNumber: 'V-1', today: '2026-12-27', nowIso: '2026-12-27T10:00:00Z' };
  it('erzeugt einen Entwurf mit exakt dem Sonderpreis, ohne Unterschrift oder Freigabe', () => {
    const r = contractSnapshot(original, lo, ids);
    if (r.ok === false) throw new Error(r.error);
    expect(r.snapshot.payment.discount).toBe(Math.round((500 + p.savingsGross) * 100) / 100);
    expect(baseTotals({ priceMode: 'gross', lines: r.snapshot.lines, paymentDiscount: r.snapshot.payment.discount })).toEqual({ net: p.newNet, gross: p.newGross });
    expect(r.snapshot).toMatchObject({ status: 'draft', approvalStatus: 'pending', offerNumber: 'ANG-2', validUntil: '2027-01-02', lastOffer: { lo_id: 'lo1', lo_number: 'LSO-2026-00009' } });
    expect(r.snapshot.signedAt).toBeUndefined();
    expect(r.snapshot.lines).toEqual(original.lines);
    expect(r.rateCheck).toBe(false);
    expect(original.payment.discount).toBe(500); // Original bleibt unverändert
  });
  it('verlangt bei Finanzierung die Neuberechnung der Rate', () => {
    const r = contractSnapshot({ ...original, payment: { type: 'Mietkauf', rate: 659, term: 48, discount: 500 } }, lo, ids);
    expect(r.ok && r.rateCheck).toBe(true);
    expect(r.ok && r.snapshot.listNote).toMatch(/neu berechnen/);
  });
  it('lehnt ab, wenn der Sonderpreis nicht exakt abbildbar ist', () => {
    expect(contractSnapshot(original, { ...lo, new_gross: p.newGross - 5 }, ids).ok).toBe(false);
    expect(contractSnapshot({ lines: null }, lo, ids).ok).toBe(false);
  });
  it('füllt die WhatsApp-Vorlage nur mit den festen Platzhaltern', () => {
    const t = waTemplateText({ kunde: 'Studio A', produkt: 'Gerät', alter_preis: '1 €', rabatt: '10 %', neuer_preis: '0,90 €', ersparnis: '0,10 €', gueltig_bis: '01.01.2027', link: 'https://x', nummer: 'LSO', original: 'ANG-1' });
    expect(t).toContain('Studio A'); expect(t).toContain('https://x'); expect(t).toMatch(/STOP/); expect(t).not.toMatch(/\{\{/);
    expect(WA_TEMPLATE_BODY.startsWith('{{')).toBe(false); expect(WA_TEMPLATE_BODY.endsWith('}}')).toBe(false);
  });
});

import { atGermanCustomerProblem, atTakeoverMissing, AT_SOURCE } from './rules';

describe('Alix Austria: Übernahmefall', () => {
  const full = { de_customer_id: '11111111-1111-4111-8111-111111111111', authorized_entity: 'Beispiel GmbH', authorization_evidence: 'Schreiben vom 01.12.2026, Ablage X', tax_rule: 'Bestätigte Regel laut Steuerberatung', tax_rate: 19, tax_confirmed_by: 'Steuerberatung Muster', tax_evidence: 'E-Mail vom 02.12.2026', case_evidence: 'Freigabe RE vom 03.12.2026' };
  it('ist nur mit allen Angaben und Nachweisen vollständig', () => {
    expect(atTakeoverMissing(full)).toEqual([]);
    expect(atTakeoverMissing({})).toHaveLength(8);
    for (const k of Object.keys(full)) expect(atTakeoverMissing({ ...full, [k]: k === 'tax_rate' ? null : ' ' })).toHaveLength(1);
  });
  it('belegt keinen Steuersatz vor und lehnt ungültige Sätze ab', () => {
    expect(atTakeoverMissing({ ...full, tax_rate: undefined })[0]).toMatch(/Steuersatz/);
    expect(atTakeoverMissing({ ...full, tax_rate: '19' })[0]).toMatch(/Steuersatz/);
    expect(atTakeoverMissing({ ...full, tax_rate: 101 })[0]).toMatch(/Steuersatz/);
    expect(atTakeoverMissing({ ...full, tax_rate: 0 })).toEqual([]);
  });
  it('lässt als deutsche Kundenanlage weder den Austria-Kunden noch einen Austria-Datensatz zu', () => {
    expect(atGermanCustomerProblem(null, 'a')).toMatch(/nicht gefunden/);
    expect(atGermanCustomerProblem({ id: 'a', source_system: 'manual' }, 'a')).toMatch(/eigener Datensatz/);
    expect(atGermanCustomerProblem({ id: 'b', source_system: AT_SOURCE }, 'a')).toMatch(/Alix Austria/);
    expect(atGermanCustomerProblem({ id: 'b', source_system: 'zoho_eu_1' }, 'a')).toBeNull();
  });
});

describe('WhatsApp-Konto getrennt vom SMS-Konto', () => {
  it('zeigt den Hinweis, ohne die Freigabe davon abhängig zu machen', () => {
    const f = (sep: boolean): ReadinessFacts => ({
      email: { keys: true, domain: 'x.de', domainVerified: true, webhookEnabled: true, webhookSecretOk: true, webhookRejectsUnsigned: true, openTracking: false, receiving: false },
      sms: { configured: true, accountActive: true, sender: 'NAME', inboundUrlOk: null, callbackAuth: true, prefixes: ['+49'] },
      whatsapp: { sender: '+15550000000', senderOnline: true, inboundUrlOk: true, template: { sid: 'HX1', name: 'v', status: 'approved', category: 'MARKETING' }, callbackAuth: true, marketingConsents: 1, separateAccount: sep },
      testRecipients: { whatsapp: '+4915100000000' }, proofs: { whatsapp: { at: '2026-12-20T10:00:00Z', status: 'delivered' } }, now: '2026-12-27T10:00:00Z',
    });
    expect(buildReadiness(f(true)).whatsapp.ready).toBe(true);
    expect(buildReadiness(f(true)).whatsapp.checks.some((c) => c.key === 'account' && !c.blocking)).toBe(true);
    expect(buildReadiness(f(false)).whatsapp.checks.some((c) => c.key === 'account')).toBe(false);
  });
});

describe('Signaturschlüssel der E-Mail-Rückmeldungen', () => {
  const f = (ok: boolean | null | undefined): ReadinessFacts => ({
    email: { keys: true, domain: 'x.de', domainVerified: true, webhookEnabled: true, webhookSecretOk: ok, webhookRejectsUnsigned: true, openTracking: false, receiving: false },
    sms: { configured: false, accountActive: null, sender: null, inboundUrlOk: null, callbackAuth: null, prefixes: [] },
    whatsapp: { sender: null, senderOnline: null, inboundUrlOk: null, template: null, callbackAuth: null, marketingConsents: null },
    testRecipients: { email: 'intern@x.de' }, proofs: { email: { at: '2026-12-20T10:00:00Z', status: 'delivered' } }, now: '2026-12-27T10:00:00Z',
  });
  it('sperrt E-Mail, solange der Schlüssel nicht nachweislich passt', () => {
    expect(buildReadiness(f(true)).email.ready).toBe(true);
    for (const v of [false, null, undefined]) {
      const r = buildReadiness(f(v)).email;
      expect(r.ready).toBe(false);
      expect(r.blockers.some((b) => b.includes('Signaturschlüssel'))).toBe(true);
    }
  });
});

import { pixelMessageId, pixelToken, REPLY_SYNC_MAX_AGE_MIN } from './rules';

describe('Öffnungssignal je Nachricht und Antwortabgleich', () => {
  const secret = 'x'.repeat(40), id = '11111111-1111-4111-8111-111111111111';
  it('erkennt nur die eigene, unveränderte Kennung', async () => {
    const t = await pixelToken(secret, id);
    expect(await pixelMessageId(secret, t)).toBe(id);
    expect(await pixelMessageId('y'.repeat(40), t)).toBeNull();
    expect(await pixelMessageId(secret, t.replace(/.$/, (c) => (c === '0' ? '1' : '0')))).toBeNull();
    expect(await pixelMessageId(secret, `22222222-2222-4222-8222-222222222222.${t.split('.')[1]}`)).toBeNull();
    expect(await pixelMessageId(secret, null)).toBeNull();
    // Kundenlink und Öffnungskennung sind nicht austauschbar.
    expect(await pixelMessageId(secret, await linkToken(secret, id, 'nonce'))).toBeNull();
  });
  const facts = (mb: ReadinessFacts['email']['replyMailbox'], nums?: number | null): ReadinessFacts => ({
    email: { keys: true, domain: 'x.de', domainVerified: true, webhookEnabled: true, webhookSecretOk: true, webhookRejectsUnsigned: true, openTracking: false, receiving: false, replyMailbox: mb },
    sms: { configured: true, accountActive: true, sender: 'NAME', inboundUrlOk: null, callbackAuth: true, prefixes: ['+49'], replyNumbers: nums },
    whatsapp: { sender: null, senderOnline: null, inboundUrlOk: null, template: null, callbackAuth: null, marketingConsents: null },
    testRecipients: { email: 'intern@x.de', sms: '+4915100000000' }, proofs: { email: { at: '2026-12-20T10:00:00Z', status: 'delivered' }, sms: { at: '2026-12-20T10:00:00Z', status: 'delivered' } }, now: '2026-12-27T10:00:00Z',
  });
  const get = (f: ReadinessFacts, ch: 'email' | 'sms', key: string) => buildReadiness(f)[ch].checks.find((c) => c.key === key)!;
  it('meldet die automatische Zuordnung nur bei angebundenem, aktuell abgeglichenem Postfach – ohne die Freigabe zu ändern', () => {
    const fresh = facts({ address: 'a@x.de', connected: true, lastRun: '2026-12-27T09:50:00Z' });
    expect(get(fresh, 'email', 'inbound').ok).toBe(true);
    expect(buildReadiness(fresh).email.ready).toBe(true);
    const stale = new Date(Date.parse('2026-12-27T10:00:00Z') - (REPLY_SYNC_MAX_AGE_MIN + 5) * 60_000).toISOString();
    for (const mb of [{ address: 'a@x.de', connected: true, lastRun: stale }, { address: 'a@x.de', connected: false, lastRun: null }, { address: null, connected: false, lastRun: null }, null]) {
      const f = facts(mb);
      expect(get(f, 'email', 'inbound').ok).toBe(false);
      expect(get(f, 'email', 'inbound').blocking).toBe(false);
      expect(buildReadiness(f).email.ready).toBe(true);
    }
    expect(get(fresh, 'email', 'open').detail).toMatch(/keine Lesebestätigung/);
  });
  it('erfindet keine SMS-Antwortmöglichkeit und keinen Lesenachweis', () => {
    expect(get(facts(null, 0), 'sms', 'reply_number').ok).toBe(false);
    expect(get(facts(null, undefined), 'sms', 'reply_number').detail).toMatch(/nicht prüfbar/);
    expect(get(facts(null, 2), 'sms', 'reply_number').ok).toBe(true);
    expect(get(facts(null, 2), 'sms', 'reply').ok).toBe(false);
    expect(get(facts(null, 2), 'sms', 'read').ok).toBe(false);
    expect(buildReadiness(facts(null, 0)).sms.ready).toBe(true);
  });
});
