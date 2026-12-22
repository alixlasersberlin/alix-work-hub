import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { boundedMetadata, META_MAX_BYTES } from "./metadata.ts";

Deno.test("übliche Anfrage bleibt unverändert", () => {
  const body = { customer: { name: "A B", email: "a@b.de" }, project: { additional_services: ["x"] }, rating: 4 };
  assertEquals(boundedMetadata(body), body);
});
Deno.test("zu große Anfrage wird nicht vollständig gespeichert", () => {
  const body: Record<string, string> = {};
  for (let i = 0; i < 50; i++) body[`f${i}`] = "x".repeat(4000);
  const meta = boundedMetadata(body);
  assertEquals(meta.truncated, true);
  assert(JSON.stringify(meta).length < META_MAX_BYTES);
});
Deno.test("lange Texte, tiefe Verschachtelung und viele Felder werden begrenzt", () => {
  const meta = boundedMetadata({ t: "y".repeat(10_000), d: { a: { b: { c: { e: 1 } } } }, l: Array(500).fill(1) }) as any;
  assertEquals(meta.t.length, 4000);
  assertEquals(meta.d.a.b.c, null);
  assertEquals(meta.l.length, 100);
});
Deno.test("kein Objekt ergibt leere Zusatzangaben", () => {
  assertEquals(boundedMetadata("text"), {});
  assertEquals(boundedMetadata([1]), {});
});
