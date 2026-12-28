import { describe, expect, it } from 'vitest';
import { isManualEntryWithoutAccount, statementScope } from './statementScope';

describe('Vollständigkeit eines Kontoauszugs', () => {
  it('erkennt einen vollständigen Auszug', () => {
    expect(statementScope('Outbank_Export_20261217.csv', 'csv').complete).toBe(true);
    expect(statementScope('auszug.sta', 'mt940').complete).toBe(true);
    expect(statementScope('camt.xml', 'camt053').complete).toBe(true);
  });
  it('wertet gefilterte und Teil-Exporte nicht als vollständigen Auszug', () => {
    for (const name of ['Outbank_Export_20261105_nur_Kunden.csv', 'Export gefiltert.csv', 'Teilexport.csv', 'Abgleich_Bankbuchungen.csv', 'Abstimmliste.csv']) {
      expect(statementScope(name, 'csv').complete, name).toBe(false);
    }
  });
  it('wertet Tabellen, PDF-Listen und untertägige Meldungen nicht als vollständigen Auszug', () => {
    for (const format of ['xlsx', 'pdf', 'camt052', 'camt054', 'unbekannt', '', null]) {
      expect(statementScope('Outbank_Export.csv', format).complete, String(format)).toBe(false);
    }
  });
  it('hält ein Wort wie „Nürnberg“ oder „Turnier“ nicht für einen Filterhinweis', () => {
    expect(statementScope('Konto_Nuernberg_Turnier.csv', 'csv').complete).toBe(true);
  });
});

describe('Manuell dokumentierte Rücklastschrift ohne Konto', () => {
  it('kennzeichnet nur manuell erfasste Zeilen ohne Konto und ohne Import', () => {
    expect(isManualEntryWithoutAccount({ bank_account_id: null, bank_import_id: null, raw_data: { source: 'manual_return_debit' } })).toBe(true);
    expect(isManualEntryWithoutAccount({ bank_account_id: 'a', bank_import_id: 'i', raw_data: { Konto: 'x' } })).toBe(false);
    expect(isManualEntryWithoutAccount({ bank_account_id: null, bank_import_id: null, raw_data: {} })).toBe(false);
    expect(isManualEntryWithoutAccount({ bank_account_id: 'a', bank_import_id: null, raw_data: { source: 'manual_return_debit' } })).toBe(false);
  });
});
