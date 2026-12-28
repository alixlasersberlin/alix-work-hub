import { describe, expect, it } from 'vitest';
import { claimRefusalMessage, isExplicitSendFailure, SendRejected, sendStatusLabel, smsResultIsExplicitFailure } from './dunningClaim';

describe('Mahnungsreservierung', () => {
  it('nennt bei wiederholter Mahnstufe keinen zweiten Versand', () => {
    expect(claimRefusalMessage({ claimed: false, reason: 'recent', last_at: '2026-09-21T00:50:05Z' })).toMatch(/kein zweiter Versand/);
  });
  it('benennt Zahlung, Abgabe, Klärung und ungültige Rechnung als Sperrgrund', () => {
    expect(claimRefusalMessage({ claimed: false, reason: 'paid' })).toMatch(/bezahlt/);
    expect(claimRefusalMessage({ claimed: false, reason: 'handed_over' })).toMatch(/abgegeben/);
    expect(claimRefusalMessage({ claimed: false, reason: 'case_active' })).toMatch(/Mahnsperre/);
    expect(claimRefusalMessage({ claimed: false, reason: 'invalid' })).toMatch(/storniert/);
    expect(claimRefusalMessage(null)).toMatch(/nichts versendet/);
  });
  it('wertet nur eine ausdrückliche Ablehnung als sicher nicht versendet', () => {
    expect(isExplicitSendFailure(new SendRejected('abgelehnt'))).toBe(true);
    expect(isExplicitSendFailure({ context: { status: 423 } })).toBe(true);
    expect(isExplicitSendFailure({ context: { status: 400 } })).toBe(true);
  });
  it('lässt unklare Ergebnisse gesperrt', () => {
    expect(isExplicitSendFailure({ context: { status: 500 } })).toBe(false);
    expect(isExplicitSendFailure({ context: { status: 504 } })).toBe(false);
    expect(isExplicitSendFailure(new Error('Failed to fetch'))).toBe(false);
    expect(isExplicitSendFailure(undefined)).toBe(false);
  });
  it('zeigt einen unbestätigten Versand nicht als fehlgeschlagen oder versendet', () => {
    expect(sendStatusLabel('claimed')).toBe('Versand unbestätigt');
    expect(sendStatusLabel('sent')).toBe('versendet');
    expect(sendStatusLabel('failed')).toBe('fehlgeschlagen');
  });
  it('sperrt die Mahnung bei eingehaltenem Ratenplan', () => {
    expect(claimRefusalMessage({ claimed: false, reason: 'plan_active' })).toMatch(/Ratenplan/);
  });
  it('sperrt die Mahnung bei offener Bank-Einzelprüfung', () => {
    expect(claimRefusalMessage({ claimed: false, reason: 'review_hold' })).toMatch(/Einzelprüfung/);
  });
  it('hält die SMS-Reservierung bei unbestätigtem Versandergebnis', () => {
    expect(smsResultIsExplicitFailure({ error: 'Versandergebnis nicht bestätigt; nicht automatisch erneut senden' })).toBe(false);
    expect(smsResultIsExplicitFailure({ success: false, error: 'Ungültige Mobilnummer' })).toBe(true);
    expect(smsResultIsExplicitFailure({ success: true })).toBe(false);
  });
  it('Rechnung bereits über anderen Mahnweg gemahnt: 24 Stunden keine zweite Mahnung', () => {
    expect(claimRefusalMessage({ claimed: false, reason: 'other_path' })).toMatch(/24 Stunden.*anderen Mahnweg/);
  });
});
