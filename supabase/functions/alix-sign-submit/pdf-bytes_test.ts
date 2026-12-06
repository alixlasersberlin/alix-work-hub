import { assertEquals } from 'jsr:@std/assert@1'
import { base64ToBytes, bytesToByteaHex, sha256Hex } from './pdf-bytes.ts'

Deno.test('decodes plain base64 and data URLs to the same bytes', () => {
  const b64 = btoa('%PDF-1.7\n\x00\xff')
  const expected = [37, 80, 68, 70, 45, 49, 46, 55, 10, 0, 255]
  assertEquals([...base64ToBytes(b64)], expected)
  assertEquals([...base64ToBytes(`data:application/pdf;base64,${b64}`)], expected)
})

Deno.test('bytea literal matches the previous per-byte encoding', () => {
  const bytes = new Uint8Array([0, 1, 15, 16, 255])
  let old = '\\x'
  for (const b of bytes) old += b.toString(16).padStart(2, '0')
  assertEquals(bytesToByteaHex(bytes), old)
})

Deno.test('hash is the SHA-256 of the PDF bytes', async () => {
  assertEquals(
    await sha256Hex(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})

Deno.test('a 9.5 MB PDF is converted without building per-byte strings', async () => {
  const bytes = new Uint8Array(9_500_000).fill(171)
  const hex = bytesToByteaHex(bytes)
  assertEquals(hex.length, 2 + bytes.length * 2)
  assertEquals(hex.slice(-4), 'abab')
  assertEquals((await sha256Hex(bytes)).length, 64)
})
