// ALIX Last Offer Management – Übernahme eines angenommenen Sonderangebots in den bestehenden Vertragsabschluss.
// Es entsteht ein verknüpfter Angebotsentwurf über den normalen Speicherweg; nie Unterschrift, Freigabe oder Auftrag.
import { loCall } from './api';
import { berlinToday, contractSnapshot } from './rules';

export type ContractResult = { mode: 'created' | 'exists' | 'test'; offerNumber: string | null; rateCheck: boolean };

export async function createContractDraft(loId: string): Promise<ContractResult> {
  const claim = await loCall('contract_claim', { id: loId });
  if (claim.mode === 'exists') return { mode: 'exists', offerNumber: claim.offer_number, rateCheck: false };
  const nowIso = new Date().toISOString();
  if (claim.mode === 'test') {
    // Testbereich: nur rechnerische Prüfung, es wird kein Angebot angelegt.
    const r = contractSnapshot(claim.original, claim.lo, { offerNumber: 'TEST-ENTWURF', caseNumber: null, today: berlinToday(), nowIso });
    if (r.ok === false) throw new Error(r.error);
    return { mode: 'test', offerNumber: null, rateCheck: r.rateCheck };
  }
  const { ensureCaseNumber, nextNumber } = await import('@/lib/number-ranges');
  const { upsertOffer } = await import('@/lib/offers-store');
  const probe = contractSnapshot(claim.original, claim.lo, { offerNumber: 'x', caseNumber: null, today: berlinToday(), nowIso });
  if (probe.ok === false) throw new Error(probe.error); // vor der Nummernvergabe prüfen, damit keine Nummer verbraucht wird
  const caseNumber = await ensureCaseNumber(null);
  const offerNumber = await nextNumber('offer', () => `ANG-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`, { caseNumber });
  const r = contractSnapshot(claim.original, claim.lo, { offerNumber, caseNumber: caseNumber || null, today: berlinToday(), nowIso });
  if (r.ok === false) throw new Error(r.error);
  await upsertOffer(r.snapshot);
  const done = await loCall('contract_done', { id: loId, offer_number: offerNumber });
  return { mode: done.mode === 'exists' ? 'exists' : 'created', offerNumber: done.offer_number ?? offerNumber, rateCheck: r.rateCheck };
}
