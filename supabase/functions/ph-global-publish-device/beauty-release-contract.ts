export const beautyReleaseEndpoint = 'https://alix-beauty.com/api/public/product-hub/release';

export function buildBeautyRelease(product: Record<string, unknown>, actorId: string, publicationId: string, approvedAt: string) {
  if (typeof product.alix_product_id !== 'string' || !product.alix_product_id.trim() || typeof product.updated_at !== 'string' || !Number.isFinite(Date.parse(product.updated_at))) throw new Error('Beauty-Gerätekennung oder Quellversion fehlt');
  return { schema_version: 1, publication_id: publicationId, hub_id: product.alix_product_id, version: product.updated_at,
    channel: 'beautyco', country: 'DE', locale: 'de', target_origin: 'https://alix-beauty.com', dry_run: true,
    approval: { source: 'alixwork', role: 'Super Admin', actor_id: actorId, approved_at: approvedAt } };
}

export function confirmedBeautyRelease(reply: Record<string, unknown>, request: Record<string, unknown>, dry: boolean) {
  if (reply.ok !== true || reply.online !== !dry || reply.dry_run !== dry || reply.state !== (dry ? 'validated' : 'online') ||
    !['hub_id', 'version', 'publication_id', 'channel'].every(field => reply[field] === request[field]) || reply.channel !== 'beautyco') return false;
  if (typeof reply.public_url !== 'string' || !/^https:\/\/alix-beauty\.com\/beauty-geraete\/[a-z0-9-]+$/.test(reply.public_url)) return false;
  return dry || (typeof reply.content_hash === 'string' && /^[a-f0-9]{64}$/.test(reply.content_hash));
}

/** Receiver contract: 409 = refused before anything was stored; 502 + restored = staged change rolled back.
 *  Only these explicit replies for the very same publication free the reservation; all else stays uncertain. */
export function rejectedBeforeWrite(status: number, reply: Record<string, unknown>, request: Record<string, unknown>) {
  if (reply?.ok !== false || reply.online !== false || reply.publication_id !== request.publication_id) return false;
  return status === 409 || (status === 502 && reply.restored === true);
}

/** Stored ONLINE receipt for exactly the requested hub ID and version, with no offline or pending state; otherwise null. */
export function alreadyOnline(snapshot: Record<string, any> | null | undefined, request: Record<string, unknown>) {
  const proof = snapshot?.beauty_online;
  if (!proof || snapshot?.beauty_offline || snapshot?.beauty_offline_pending || snapshot?.beauty_pending) return null;
  return proof.ok === true && proof.online === true && proof.state === 'online' && proof.channel === 'beautyco' &&
    proof.hub_id === request.hub_id && proof.version === request.version ? proof : null;
}

const REJECTION_TEXT: Record<string, string> = {
  STALE_RELEASE_VERSION: 'alix-beauty.com hat bereits diesen oder einen neueren Stand; Gerät im Product Hub ändern und speichern, dann erneut freigeben',
  SOURCE_VERSION_MISMATCH: 'Das Gerät wurde während der Freigabe erneut gespeichert; bitte noch einmal freigeben',
  RELEASE_VALIDATION_FAILED: 'Pflichtangaben für alix-beauty.com fehlen oder sind ungültig (Hauptbild, Name, Kurz-/Langtext, Produktgruppe, Kurzlink)',
  DEVICE_NOT_ALLOWED: 'alix-beauty.com nimmt keine Laser-/Haarentfernungsgeräte an (Produktgruppe oder Anwendung)',
  DEVICE_SLUG_CONFLICT: 'Der Kurzlink ist auf alix-beauty.com bereits an ein anderes Gerät vergeben',
  INVALID_RELEASE_PATCH: 'alix-beauty.com lehnt ein übermitteltes Feld ab; Anpassung auf der Webseite nötig',
  STALE_CHANNEL_VERSION: 'alix-beauty.com hat diesen Gerätestand bereits vermerkt und nimmt nur einen neueren an; AlixWork erzeugt dafür beim Veröffentlichen automatisch einen neuen Stand',
  PUBLIC_RENDER_CHECK_FAILED: 'Die öffentliche Geräteseite zeigte den neuen Stand nicht; die Webseite hat nichts übernommen',
  AUTHORITATIVE_READ_FAILED: 'alix-beauty.com konnte die Gerätedaten nicht abrufen',
};
/** Plain reason for the release dialog; unknown codes stay visible unchanged. */
export function beautyRejectionText(code: unknown) {
  return typeof code === 'string' && REJECTION_TEXT[code] ? `${REJECTION_TEXT[code]} (${code})` : String(code ?? 'unbekannt');
}
