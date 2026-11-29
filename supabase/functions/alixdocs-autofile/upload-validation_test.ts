import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { MAX_UPLOAD_BYTES, validateUploadEnvelope } from './upload-validation.ts';

Deno.test('autofile uses the existing 50 MiB AlixDocs maximum', () => assertEquals(MAX_UPLOAD_BYTES, 52428800));
Deno.test('autofile accepts PDF and image payloads', () => {
  assertEquals(validateUploadEnvelope(btoa('%PDF-1.7\nfixture'), 'application/pdf'), null);
  assertEquals(validateUploadEnvelope(btoa('synthetic-image'), 'image/png'), null);
});
Deno.test('autofile rejects executable and HTML MIME types', () => {
  assertEquals(validateUploadEnvelope('YQ==', 'text/html'), 'mime_not_allowed');
  assertEquals(validateUploadEnvelope('YQ==', 'application/x-msdownload'), 'mime_not_allowed');
});
Deno.test('autofile rejects malformed non-string or empty base64', () => {
  for (const content of [null, {}, '', '!!!!', 'YQ=', 'data:application/pdf;base64,YQ==']) assertEquals(validateUploadEnvelope(content, 'application/pdf'), 'invalid_base64');
});
Deno.test('autofile rejects oversized input before decoding', () => {
  assertEquals(validateUploadEnvelope('A'.repeat(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 4), 'application/pdf'), 'file_too_large');
});