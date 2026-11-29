// Match the existing AlixDocs upload policy without changing stored files.
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MIMES = new Set([
  'application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp',
  'image/heic', 'image/heif', 'image/gif', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'text/csv',
]);

export function validateUploadEnvelope(content: unknown, mime: unknown): string | null {
  if (typeof mime !== 'string' || !MIMES.has(mime)) return 'mime_not_allowed';
  if (typeof content !== 'string' || !content.length) return 'invalid_base64';
  if (content.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4) return 'file_too_large';
  if (content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) return 'invalid_base64';
  const padding = content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0;
  if (content.length / 4 * 3 - padding > MAX_UPLOAD_BYTES) return 'file_too_large';
  return null;
}