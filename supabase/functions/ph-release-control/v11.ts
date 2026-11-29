export type Check = { name: string; passed: boolean; detail: string };
/** Manifest, not today's production rows, is the authoritative restore target. */
export function manifestPreflight(manifest: any, restored: Record<string, any[]>, hashFailures: string[]) {
  const tables = Object.keys(manifest.counts ?? {}).filter(t => t.startsWith('ph_'));
  const checks: Check[] = [{ name: 'SHA-256', passed: hashFailures.length === 0, detail: hashFailures.join('; ') || 'Alle gelesenen Teile stimmen' }];
  for (const t of tables) checks.push({ name: t, passed: restored[t]?.length === manifest.counts[t], detail: `${restored[t]?.length ?? 0} / ${manifest.counts[t]} Datensätze laut Sicherungsmanifest` });
  const ids = new Set((restored.ph_products ?? []).map(p => p.id));
  for (const t of ['ph_media', 'ph_documents', 'ph_product_channels']) {
    const orphans = (restored[t] ?? []).filter(r => r.product_id && !ids.has(r.product_id)).length;
    checks.push({ name: `${t}: Gerätezuordnung`, passed: orphans === 0, detail: `${orphans} verwaiste Zuordnungen` });
  }
  return { passed: tables.includes('ph_products') && checks.every(c => c.passed), checks };
}

/** A successful local preview is never a receiver's confirmation. */
export function evaluateApex(bundle: any, local: any, channel: 'de' | 'com', receiverConfirmed = false, slug = 'alix-apex') {
  const all = [...(bundle.products ?? []), ...(bundle.offline_products ?? [])];
  const matches = all.filter(p => p.slug === slug);
  const p = matches[0];
  const valid = matches.length === 1 && local?.slug === slug && p?.alix_product_id === local?.alix_product_id;
  const emergency = bundle.sync_scope?.emergency_stopped === true;
  const allBlocked = all.every(p => p.sync_allowed === false);
  const checks: Check[] = [
    { name: 'Eindeutige Geräteidentifikation', passed: valid, detail: valid ? String(p.alix_product_id) : 'Pilotgerät fehlt, ist mehrdeutig oder hat eine abweichende Kennung' },
    { name: 'Kanal und Vertrag', passed: bundle.channel === channel && bundle.contract === '1.3', detail: `${bundle.channel ?? 'fehlt'} · v${bundle.contract ?? 'fehlt'}` },
    { name: 'Notstopp – serverseitiger Abruf', passed: !emergency || allBlocked, detail: emergency ? (allBlocked ? 'Alle Übernahmen gesperrt' : 'Mindestens ein Gerät ist trotz Notstopp übernehmbar') : 'Kein aktiver Notstopp im Abruf' },
    { name: 'Empfänger bestätigt ausschließlich das Pilotgerät', passed: receiverConfirmed, detail: receiverConfirmed ? 'Signiert bestätigt' : 'Nicht vollständig geprüft: bestehende Testrückmeldung enthält keinen Pilotgeräte-Nachweis' },
  ];
  return { passed: checks.every(c => c.passed), checks, product: p ?? null, excluded: all.filter(x => x !== p).map(x => x.alix_product_id), emergency };
}
// Evaluates signed receiver evidence from a connection_test receipt. Missing evidence never passes.
export function evaluateReceiverEvidence(receipt: any, bundle: any, slug: string, assetCount: number) {
  const all = [...(bundle.products ?? []), ...(bundle.offline_products ?? [])];
  const expected = all.filter(p => p.sync_allowed === true).map(p => String(p.alix_product_id)).sort();
  const scope = receipt?.pilot_scope;
  const got = Array.isArray(scope?.allowed_ids) ? scope.allowed_ids.map(String).sort() : null;
  const pilot = all.find(p => p.slug === slug);
  const onlyPilot = got !== null && got.every((id: string) => id === String(pilot?.alix_product_id));
  const same = got !== null && JSON.stringify(got) === JSON.stringify(expected);
  const stopMatch = scope && scope.emergency_stopped === (bundle.sync_scope?.emergency_stopped === true);
  const scopeOk = !!(same && onlyPilot && stopMatch);
  const m = Array.isArray(receipt?.media_check) ? receipt.media_check.find((x: any) => x.slug === slug) : null;
  const mediaOk = !!m && assetCount > 0 && m.total === assetCount && m.ok === m.total && (m.failed ?? []).length === 0;
  const applied = Array.isArray(receipt?.applied_state) ? receipt.applied_state : null;
  const entry = applied?.find((x: any) => x.slug === slug);
  return [
    { name: 'Empfänger bestätigt ausschließlich das Pilotgerät', passed: scopeOk, detail: !scope ? 'Nicht vollständig geprüft: keine signierte Pilotgeräte-Rückmeldung' :
      scopeOk ? (got!.length === 0 ? 'Signiert bestätigt: Notstopp aktiv, keine Übernahme zugelassen' : 'Signiert bestätigt: nur das Pilotgerät zugelassen') : 'Empfängerumfang weicht vom Abruf ab' },
    { name: 'Bilder und Dokumente', passed: mediaOk, detail: !m ? `${assetCount} Verweise; keine signierte Medienprüfung der Webseite` : `${m.ok} von ${m.total} erreichbar (AlixWork: ${assetCount} Verweise)${(m.failed ?? []).length ? `, ${m.failed.length} fehlerhaft` : ''}` },
    { name: 'Änderungserkennung auf der Webseite', passed: applied !== null, detail: applied === null ? 'Kein gespeicherter Empfängerstand übermittelt' : entry ? `Übernommener Stand: ${entry.version ?? 'ohne Version'}` : 'Empfängerstand wird gemeldet; für das Pilotgerät noch nichts übernommen' },
  ];
}
