import { decodeBase64, encodeHex } from 'jsr:@std/encoding@1'

/** Decodes a base64 PDF (optionally a data URL) without per-byte string work. */
export function base64ToBytes(b64: string): Uint8Array {
  const comma = b64.startsWith('data:') ? b64.indexOf(',') : -1
  return decodeBase64(comma >= 0 ? b64.slice(comma + 1) : b64)
}

/**
 * PostgREST bytea literal (\x<hex>). Built in one pass: appending two characters
 * per byte in a loop kept millions of string fragments alive and exceeded the
 * worker memory limit for signed PDFs above ~4 MB.
 */
export function bytesToByteaHex(bytes: Uint8Array): string {
  return '\\x' + encodeHex(bytes)
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return encodeHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)))
}
