import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { automationLabel, deriveAutomation, UNVERIFIED } from './automationStatus';

const acc = (id: string, auto = false) => ({ id, account_name: `Konto ${id}`, automatic_booking_enabled: auto });

describe('Status von Bank-Automatik und Finanzsperre', () => {
  it('nennt die Automatik deaktiviert, wenn kein lesbares aktives Bankkonto automatisch bucht', () => {
    const s = deriveAutomation([acc('a'), acc('b')], [], []);
    expect(s.bankAuto).toBe('off');
    expect(automationLabel('bank', s)).toBe('Automatik deaktiviert – manuelle Prüfung');
  });

  it('behauptet ohne lesbare Bankkonten nichts – weder aktiv noch deaktiviert', () => {
    for (const s of [deriveAutomation(null, null, null), deriveAutomation([], [], [])]) {
      expect(automationLabel('bank', s)).toBe(UNVERIFIED);
      expect(automationLabel('dunning', s)).toBe(UNVERIFIED);
    }
    expect(automationLabel('bank', null)).toBe(UNVERIFIED);
    expect(automationLabel('dunning', undefined)).toBe(UNVERIFIED);
    expect(automationLabel('dunning', null, true)).toBe('Status wird geprüft …');
  });

  it('meldet „Versand gesperrt“ nur bei belegter Sperre: aktives Konto mit Buchungen und Auszug in Prüfung', () => {
    const held = deriveAutomation([acc('a'), acc('b')], ['b'], ['b']);
    expect(held.hold).toBe('held');
    expect(held.holdReason).toContain('Konto b');
    expect(automationLabel('dunning', held)).toBe('Versand gesperrt');
    // Auszug in Prüfung auf einem Konto ohne Buchungen oder nicht lesbare Importe belegen die Sperre nicht
    expect(automationLabel('dunning', deriveAutomation([acc('a')], ['a'], []))).toBe(UNVERIFIED);
    expect(automationLabel('dunning', deriveAutomation([acc('a')], null, null))).toBe(UNVERIFIED);
    expect(automationLabel('dunning', deriveAutomation([acc('a')], ['fremd'], ['fremd']))).toBe(UNVERIFIED);
  });

  it('nennt eine eingeschaltete automatische Buchung nur, wenn ein Konto sie belegt', () => {
    expect(automationLabel('bank', deriveAutomation([acc('a', true), acc('b')], [], []))).toBe('Automatische Buchung auf 1 Bankkonto eingeschaltet');
  });
});
