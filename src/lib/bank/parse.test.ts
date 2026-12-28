import { describe, expect, it } from 'vitest';
import { applyMapping, detectFormat, duplicateHash, isReturnDebit, parseCamt, parsePdfText } from './parse';

/** Unit-Tests der echten Import-Parser mit erfundenen Kontoauszugsdaten. */
const camt = (amount: string, ccy = 'EUR', ref = 'REF-1', ind = 'CRDT') => `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Ntry><Amt Ccy="${ccy}">${amount}</Amt><CdtDbtInd>${ind}</CdtDbtInd><BookgDt><Dt>2026-12-01</Dt></BookgDt><ValDt><Dt>2026-12-01</Dt></ValDt>
<NtryDtls><TxDtls><Refs><AcctSvcrRef>${ref}</AcctSvcrRef><EndToEndId>E2E-${ref}</EndToEndId></Refs>
<RltdPties><Dbtr><Nm>Studio Beispiel</Nm></Dbtr><DbtrAcct><Id><IBAN>DE02120300000000202051</IBAN></Id></DbtrAcct></RltdPties>
<RmtInf><Ustrd>Rechnung RE-2026-0100</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

describe('Kontoauszugsimport – CAMT', () => {
  it('liest Betrag, Währung, Datum, Zahler und Referenzen', () => {
    const [tx] = parseCamt(camt('500.00'));
    expect(tx).toMatchObject({
      amount: 500, currency: 'EUR', booking_date: '2026-12-01', transaction_type: 'eingang', sender_receiver_name: 'Studio Beispiel',
      sender_receiver_iban: 'DE02120300000000202051', bank_reference: 'REF-1', end_to_end_reference: 'E2E-REF-1', invalid: false,
    });
    expect(tx.purpose).toContain('RE-2026-0100');
  });
  it('übernimmt die Währung der Buchung und bucht Belastungen negativ', () => {
    expect(parseCamt(camt('120.50', 'CHF'))[0].currency).toBe('CHF');
    expect(parseCamt(camt('42.00', 'EUR', 'R-2', 'DBIT'))[0]).toMatchObject({ amount: -42, transaction_type: 'ausgang' });
  });
  it('liefert bei einer Datei ohne Buchungen nichts, statt etwas zu erfinden', () => {
    expect(parseCamt('<Document><BkToCstmrStmt/></Document>')).toEqual([]);
  });
  it('erkennt CAMT-Dateien am Inhalt', () => {
    expect(detectFormat('auszug.xml', camt('1.00'))).toMatch(/^camt|^xml$/);
  });
});

describe('Kontoauszugsimport – Dublettenschlüssel', () => {
  const tx = () => parseCamt(camt('500.00'))[0];
  it('ist für dieselbe Bankbuchung auf demselben Konto stabil', async () => {
    expect(await duplicateHash(tx(), 'konto-1')).toBe(await duplicateHash(tx(), 'konto-1'));
  });
  it('unterscheidet eine zweite echte Zahlung mit anderer Bankreferenz', async () => {
    const second = parseCamt(camt('500.00', 'EUR', 'REF-2'))[0];
    expect(await duplicateHash(second, 'konto-1')).not.toBe(await duplicateHash(tx(), 'konto-1'));
  });
  it('unterscheidet Konto, Währung und Betrag', async () => {
    const base = await duplicateHash(tx(), 'konto-1');
    expect(await duplicateHash(tx(), 'konto-2')).not.toBe(base);
    expect(await duplicateHash(parseCamt(camt('500.00', 'CHF'))[0], 'konto-1')).not.toBe(base);
    expect(await duplicateHash(parseCamt(camt('500.01'))[0], 'konto-1')).not.toBe(base);
  });
});

describe('Kontoauszugsimport – Tabellen und PDF', () => {
  it('markiert Zeilen ohne Betrag oder Datum als ungültig', () => {
    const rows = [{ Datum: '01.12.2026', Betrag: '100,00', Zweck: 'A' }, { Datum: '', Betrag: '50,00', Zweck: 'B' }, { Datum: '02.12.2026', Betrag: '', Zweck: 'C' }];
    const out = applyMapping(rows, { booking_date: 'Datum', amount: 'Betrag', purpose: 'Zweck' } as any);
    expect(out.map(t => !!t.invalid)).toEqual([false, true, true]);
  });
  it('meldet ein PDF ohne erkennbare Buchungszeilen als Warnung', () => {
    const r = parsePdfText('Kontoauszug ohne Buchungen');
    expect(r.transactions).toEqual([]);
    expect(r.warnings.join(' ')).toContain('keine Buchungszeilen');
  });
  it('erkennt Rücklastschriften am Buchungstext', () => {
    const [tx] = parseCamt(camt('42.00', 'EUR', 'R-9', 'DBIT'));
    expect(isReturnDebit({ ...tx, booking_text: 'Rücklastschrift', purpose: 'Retoure SEPA Lastschrift AC04' })).toBe(true);
    expect(isReturnDebit(parseCamt(camt('500.00'))[0])).toBe(false);
  });
  it.each(['REJECT', 'LS REJECT', 'sepa reject'])('erkennt das Bankkennzeichen %s bei einem Ausgang', (booking_text) => {
    const [tx] = parseCamt(camt('464.33', 'EUR', 'R-10', 'DBIT'));
    expect(isReturnDebit({ ...tx, booking_text })).toBe(true);
  });
  it('erkennt REJECT im Zweck und in den Rohdaten', () => {
    const [tx] = parseCamt(camt('464.33', 'EUR', 'R-10', 'DBIT'));
    expect(isReturnDebit({ ...tx, purpose: 'SEPA REJECT' })).toBe(true);
    expect(isReturnDebit({ ...tx, raw_data: { Buchungstext: 'REJECT' } })).toBe(true);
  });
  it('verwechselt REJECT nicht mit Teilwörtern oder normalen Ausgängen', () => {
    const [tx] = parseCamt(camt('464.33', 'EUR', 'R-10', 'DBIT'));
    for (const booking_text of ['REJECTED', 'PROJECTREJECT', 'REJECT123', 'ÜBERWEISUNG']) {
      expect(isReturnDebit({ ...tx, booking_text })).toBe(false);
    }
  });
  it('klassifiziert einen Eingang nicht allein wegen REJECT als Rückbelastung', () => {
    const [tx] = parseCamt(camt('464.33'));
    expect(isReturnDebit({ ...tx, booking_text: 'REJECT' })).toBe(false);
  });
});
