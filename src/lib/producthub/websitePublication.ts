import { PH_ACTIVE_FIELD } from './config';

/** One editorial decision; receiver receipts remain a separate technical result. */
export function websitePublication(codes: string[], isSuperAdmin: boolean) {
  if (!isSuperAdmin) throw new Error('Nur der Super Admin darf Webseiten veröffentlichen');
  if (!codes.length || codes.some(code => ['us', 'usa', 'commerce'].includes(code))) {
    throw new Error('Bitte eine unterstützte Webseite auswählen');
  }
  const product: Record<string, unknown> = { status: 'published' };
  const custom: Record<string, boolean> = {};
  for (const code of new Set(codes)) {
    const field = PH_ACTIVE_FIELD[code];
    if (field) product[field] = true;
    else custom[code] = true;
  }
  return { product, custom, channel: {
    hold: false, status: 'published', publish_state: 'published', has_pending_changes: true,
  } };
}