/**
 * alix-lasers.de and alix-lasers.com retired their direct-release receiver (HTTP 410 PRODUCT_HUB_PULL_ONLY)
 * and only pull published devices from product-hub-api. AlixWork therefore never pushes to them:
 * switching a device on/off locally is all that is needed (user decision 2026-11-30).
 */
export type GlobalPullChannel = 'com' | 'de';

const HOSTS: Record<GlobalPullChannel, string> = { com: 'alix-lasers.com', de: 'alix-lasers.de' };

export function isGlobalPullOnly(code: string): code is GlobalPullChannel {
  return code === 'com' || code === 'de';
}

export function globalPullNote(code: GlobalPullChannel): string {
  return `${HOSTS[code]} übernimmt Texte und Fotos beim nächsten automatischen Abruf`;
}

export function globalPullOfflineNote(code: GlobalPullChannel): string {
  return `In AlixWork deaktiviert – ${HOSTS[code]} entfernt das Gerät beim nächsten automatischen Abruf`;
}
