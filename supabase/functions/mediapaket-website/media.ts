import type { LovableMcp } from './lovable-mcp.ts';
import { JobError } from './service.ts';

export const MAX_ORIGINAL_FILES = 10;
/** Only the authorized package's original images; no storage URLs, private notes or identifiers leave the app. */
export async function prepareOriginalFiles(rows: Record<string, any>[], read: (path: string) => Promise<Uint8Array>, mcp: LovableMcp): Promise<string[]> {
  const images = rows.filter((r) => r.scope !== 'internal' && r.approval_status !== 'rejected' && ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(r.mime_type));
  const max = 20 * 1024 * 1024;
  // Lovable accepts at most 10 files per message; checked before any upload so nothing is sent and nothing is dropped unnoticed.
  if (images.length > MAX_ORIGINAL_FILES) throw new JobError('media_limit', `Lovable nimmt höchstens ${MAX_ORIGINAL_FILES} Originalbilder je Auftrag an, dieses Mediapaket enthält ${images.length}. Bitte ${images.length - MAX_ORIGINAL_FILES} Bild(er) im Mediapaket entfernen oder ablehnen und erneut starten. Es wurde kein Website-Auftrag gesendet.`, 422);
  if (images.reduce((n, r) => n + Number(r.file_size || 0), 0) > max) throw new JobError('media_limit', 'Die Originalbilder überschreiten zusammen 20 MB. Bitte die Website-Bilder im Mediapaket reduzieren.', 422);
  const files: { name: string; type: string; bytes: Uint8Array }[] = [];
  let total = 0;
  // Read and validate every file before uploading any; never silently drop inaccessible images.
  for (const [i, r] of images.entries()) {
    if (!r.storage_path || r.storage_path.includes('..') || r.storage_path.startsWith('/')) throw new JobError('media_unavailable', 'Ungültiger Originalbild-Verweis', 422);
    const bytes = await read(r.storage_path); total += bytes.byteLength;
    if (!bytes.byteLength || total > max) throw new JobError('media_limit', 'Originalbilder sind leer oder überschreiten zusammen 20 MB', 422);
    const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' } as Record<string, string>)[r.mime_type];
    files.push({ name: `Originalbild-${String(i + 1).padStart(2, '0')}.${ext}`, type: r.mime_type, bytes });
  }
  const ids: string[] = [];
  for (const file of files) ids.push(await mcp.uploadFile(file));
  return ids;
}