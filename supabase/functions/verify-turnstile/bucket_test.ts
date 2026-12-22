import { assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { loginBucket } from "./bucket.ts";

Deno.test("fremde Absender teilen kein Zählfach mit der betroffenen Person", () => {
  assertNotEquals(loginBucket("a@b.de", "1.1.1.1"), loginBucket("a@b.de", "2.2.2.2"));
});
Deno.test("gleicher Absender und gleiche E-Mail bleiben begrenzt", () => {
  assertEquals(loginBucket("a@b.de", "1.1.1.1"), loginBucket("a@b.de", "1.1.1.1"));
});
Deno.test("ohne Absenderadresse bleibt die bisherige Begrenzung", () => {
  assertEquals(loginBucket("a@b.de", ""), "login:a@b.de");
  assertEquals(loginBucket("", ""), "login:anon");
});
