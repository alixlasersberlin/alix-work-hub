import { describe, expect, it } from 'vitest';
import { domainCandidates, domainSlug, validDomainLabel, feeAmounts, DOMAIN_FEE_TAX_BASIS, anniversary, berlinDate, billingCycle, buildBrief, completeness, cycleKey, dueCycles, emptyState, fallbackPrompt, nextCycle, projectName, promptInput, remoteToStatus, startDecision, type Contract } from './website';

const src = {
  root: { id: 'mp-1', studio_name: 'Studio Dummy', internal_notes: 'GEHEIM intern', language: 'de', country: 'DE', customer_id: 'cust-uuid-1' },
  studio: { company_name_website: 'Dummy Beauty', desired_domain: 'dummy-beauty.example', slogan: 'Glatt.' },
  contact: { phone: '', email: 'hallo@dummy.example', street: 'Testweg', house_number: '1', postal_code: '10115', city: 'Berlin', instagram: '@dummy' },
  branding: { studio_description: 'Ein Teststudio.', preferred_colors: 'Salbei', target_group: 'Frauen 25–45' },
  hours: [{ weekday: 1, closed: false, first_start: '10:00', first_end: '18:00', notes: 'intern' }],
  treatments: [{ treatment_name: 'Haarentfernung', price: 49, show_on_website: true, sort_order: 2 }, { treatment_name: 'Versteckt', show_on_website: false }],
  prices: [{ treatment_name: 'Achseln', regular_price: 39, notes: 'Einkauf 5', active: true }],
  team: [], files: [{ category: 'logo', original_filename: 'logo.png', storage_path: 'secret/path', internal_note: 'x', approval_status: 'approved' }, { category: 'x', original_filename: 'nein.png', approval_status: 'rejected' }],
  customer: { company_name: 'Dummy GmbH', phone: '+49 30 000', email: 'rechnung@dummy.example', billing_address: { city: 'Potsdam' }, external_customer_id: 'Z-999', raw_data: { balance: 1 } },
};

describe('Website-Datenbasis', () => {
  const brief = buildBrief(src);
  it('übernimmt nur veröffentlichbare Angaben und kennzeichnet Stammdaten-Übernahmen', () => {
    const json = JSON.stringify(brief);
    for (const secret of ['GEHEIM', 'secret/path', 'Z-999', 'cust-uuid-1', 'Einkauf', 'balance', 'Versteckt', 'nein.png', 'rechnung@dummy']) expect(json).not.toContain(secret);
    expect(brief.contact.phone).toBe('+49 30 000');
    expect(brief.from_master).toEqual(['Telefon']);
    expect(brief.address.city).toBe('Berlin');
    expect(brief.media).toEqual([{ category: 'logo', original_filename: 'logo.png' }]);
    expect(brief.legal.missing.length).toBeGreaterThan(0);
  });
  it('meldet fehlende Pflichtdaten', () => {
    expect(completeness(brief).ready).toBe(true);
    const empty = completeness(buildBrief({ root: {} }));
    expect(empty.ready).toBe(false);
    expect(empty.missing_required).toContain('Firmen-/Studioname');
    expect(empty.missing_required).toHaveLength(5);
  });
  it('gibt Zusatzwünsche und Änderungsanforderung in die Prompt-Eingabe', () => {
    expect(promptInput(brief, ' Bitte ruhig ', 'Preise aktualisieren')).toMatch(/Zusätzliche Wünsche[\s\S]*Bitte ruhig[\s\S]*Änderungsanforderung[\s\S]*Preise aktualisieren/);
    expect(promptInput(brief, '')).not.toContain('Zusätzliche Wünsche');
    expect(fallbackPrompt(brief, 'X')).toContain('Noch zu ergänzen');
  });
  it('vergibt je Kunde einen eigenen Projektnamen', () => {
    expect(projectName('Dummy Beauty', 'aaaaaaaa-1111')).toBe('Dummy Beauty · MP-AAAAAAAA');
    expect(projectName('Dummy Beauty', 'bbbbbbbb-1111')).not.toBe(projectName('Dummy Beauty', 'aaaaaaaa-1111'));
  });
});

describe('Auftragszustände', () => {
  const now = Date.parse('2026-12-25T10:00:00Z');
  it('sperrt Doppelklicks und legt nie blind ein zweites Projekt an', () => {
    expect(startDecision(emptyState(), now)).toBe('create');
    expect(startDecision({ ...emptyState(), status: 'starting', lock: { op_id: 'a', at: '2026-12-25T09:59:00Z' } }, now)).toBe('busy');
    expect(startDecision({ ...emptyState(), status: 'building', project: { id: 'p', name: 'n', created_at: '' } }, now)).toBe('busy');
    expect(startDecision({ ...emptyState(), status: 'uncertain', attempted_name: 'n' }, now)).toBe('reconcile');
    expect(startDecision({ ...emptyState(), status: 'starting', attempted_name: 'n', lock: { op_id: 'a', at: '2026-12-25T09:00:00Z' } }, now)).toBe('reconcile');
    expect(startDecision({ ...emptyState(), status: 'built', project: { id: 'p', name: 'n', created_at: '' } }, now)).toBe('send');
    expect(startDecision({ ...emptyState(), status: 'failed', project: { id: 'p', name: 'n', created_at: '' } }, now)).toBe('send');
  });
  it('wertet nur „completed“ als fertig', () => {
    expect(remoteToStatus('completed')).toBe('built');
    expect(remoteToStatus('error')).toBe('failed');
    expect(remoteToStatus('stopped')).toBe('failed');
    expect(remoteToStatus('awaiting_input')).toBe('awaiting_input');
    expect(remoteToStatus('running')).toBe('building');
    expect(remoteToStatus('')).toBe('building');
  });
});

describe('Jahresabrechnung Domain', () => {
  const contract = (o: Partial<Contract> = {}): Contract => ({ service_start: '2026-12-25', status: 'active', billed: [], tax_basis: 'net', built: true, ...o });
  it('Beispiel aus dem Auftrag: 25.12.2026 → 15.12.2027/25.12.2027 → 15.12.2028/25.12.2028', () => {
    expect(billingCycle('2026-12-25', 0)).toMatchObject({ generate_on: '2026-12-25', due_date: '2026-12-25', period_end: '2027-12-24' });
    expect(billingCycle('2026-12-25', 0).lines).toEqual([{ name: 'Erstellung Webseite', amount: 0 }, { name: 'Jahresgebühr Domain', amount: 29.95 }]);
    expect(billingCycle('2026-12-25', 1)).toMatchObject({ generate_on: '2027-12-15', due_date: '2027-12-25' });
    expect(billingCycle('2026-12-25', 1).lines).toEqual([{ name: 'Jahresgebühr Domain', amount: 29.95 }]);
    expect(billingCycle('2026-12-25', 2)).toMatchObject({ generate_on: '2028-12-15', due_date: '2028-12-25' });
  });
  it('29. Februar: Ende Februar in Nicht-Schaltjahren, wieder der 29. im Schaltjahr', () => {
    expect(anniversary('2028-02-29', 1)).toBe('2029-02-28');
    expect(anniversary('2028-02-29', 4)).toBe('2032-02-29');
    expect(billingCycle('2028-02-29', 1).generate_on).toBe('2029-02-18');
    expect(billingCycle('2028-02-29', 4).generate_on).toBe('2032-02-19');
  });
  it('Kalendertage über Jahreswechsel, Wochenende und Feiertag unverändert', () => {
    expect(billingCycle('2026-01-05', 1)).toMatchObject({ generate_on: '2026-12-26', due_date: '2027-01-05' });
    expect(billingCycle('2026-05-11', 1).generate_on).toBe('2027-05-01');
  });
  it('erzeugt genau 10 Tage vorher, nicht früher, holt nach und nie doppelt', () => {
    expect(dueCycles(contract({ billed: [0] }), '2027-12-14').cycles).toHaveLength(0);
    expect(dueCycles(contract({ billed: [0] }), '2027-12-15').cycles.map((c) => c.index)).toEqual([1]);
    expect(dueCycles(contract({ billed: [0] }), '2029-01-10').cycles.map((c) => c.index)).toEqual([1, 2]);
    expect(dueCycles(contract({ billed: [0, 1] }), '2027-12-20').cycles).toHaveLength(0);
    expect(dueCycles(contract(), '2026-12-25').cycles.map((c) => c.index)).toEqual([0]);
    expect(cycleKey('mp', 1)).not.toBe(cycleKey('mp', 2));
  });
  it('keine Rechnung bei Fehlschlag, pausiertem/gekündigtem Vertrag oder offener Steuerbasis', () => {
    expect(dueCycles(contract({ built: false, service_start: null }), '2026-12-25')).toMatchObject({ cycles: [] });
    expect(dueCycles(contract({ status: 'paused' }), '2027-12-15').blockers).toContain('Vertrag ist pausiert');
    expect(dueCycles(contract({ status: 'cancelled' }), '2027-12-15').cycles).toHaveLength(0);
    expect(dueCycles(contract({ tax_basis: null }), '2026-12-25').blockers[0]).toMatch(/netto/);
    expect(dueCycles(contract({ tax_basis: 'gross' }), '2026-12-25').cycles).toHaveLength(0);
    expect(nextCycle(contract({ status: 'paused' }), '2027-01-01')).toBeNull();
    expect(nextCycle(contract({ billed: [0] }), '2027-01-01')).toMatchObject({ index: 1, generate_on: '2027-12-15' });
  });
  it('Nettobasis 29,95 € für Erst- und Folgerechnung, MwSt. kommt obendrauf', () => {
    expect(DOMAIN_FEE_TAX_BASIS).toBe('net');
    expect(feeAmounts(19)).toEqual({ net: 29.95, tax: 5.69, gross: 35.64 });
    expect(feeAmounts(0)).toEqual({ net: 29.95, tax: 0, gross: 29.95 });
    expect(feeAmounts(20).net).toBe(29.95);
    expect(billingCycle('2026-12-25', 0).lines[1].amount).toBe(billingCycle('2026-12-25', 3).lines[0].amount);
  });
  it('rechnet das Datum in Europe/Berlin', () => {
    expect(berlinDate(new Date('2027-12-14T23:30:00Z'))).toBe('2027-12-15');
    expect(berlinDate(new Date('2027-06-30T21:59:00Z'))).toBe('2027-06-30');
    expect(berlinDate(new Date('2027-06-30T22:00:00Z'))).toBe('2027-07-01');
  });
});

describe('Adresse unter alix-web.com', () => {
  it('transliteriert Umlaute, entfernt Sonderzeichen und normalisiert Bindestriche', () => {
    expect(domainSlug('Schönheits-Oase  Müller & Söhne GmbH!')).toBe('schoenheits-oase-mueller-soehne-gmbh');
    expect(domainSlug('  Straße_Élégance — Café  ')).toBe('strasse-elegance-cafe');
    expect(domainSlug('--Ärzte--Haus--')).toBe('aerzte-haus');
    expect(domainSlug('💅✨')).toBe('');
  });
  it('bildet Name plus Ort, ohne den Ort zu doppeln, und bleibt je Mediapaket gleich', () => {
    expect(domainCandidates('Beautystudio', 'Berlin', 'd4f44829-a05f')[0]).toBe('beautystudio-berlin');
    expect(domainCandidates('Beauty Berlin', 'Berlin', 'd4f44829-a05f')[0]).toBe('beauty-berlin');
    expect(domainCandidates('Beautystudio', '', 'd4f44829-a05f').slice(0, 2)).toEqual(['beautystudio', 'beautystudio-2']);
    expect(domainCandidates('Beautystudio', 'Berlin', 'd4f44829-a05f')).toEqual(domainCandidates('Beautystudio', 'Berlin', 'd4f44829-a05f'));
    expect(domainCandidates('Beautystudio', 'Berlin', 'd4f44829-a05f').at(-2)).toBe('beautystudio-berlin-d4f44829');
  });
  it('schließt reservierte, zu kurze und ungültige Namen aus und liefert immer eine gültige Ausweichadresse', () => {
    for (const bad of ['www', 'admin', 'api', 'mail', 'ab', '-abc', 'abc-', 'xn--abc', 'Abc', 'a_b', 'a'.repeat(64)]) expect(validDomainLabel(bad)).toBe(false);
    expect(domainCandidates('WWW', '', 'd4f44829-a05f')).toEqual(['studio-d4f44829']);
    expect(domainCandidates('💅', '', 'd4f44829-a05f')).toEqual(['studio-d4f44829']);
    const long = domainCandidates('A'.repeat(90), 'Ö'.repeat(50), 'd4f44829-a05f');
    expect(long.every((l) => l.length <= 63 && validDomainLabel(l))).toBe(true);
  });
});
