import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { requestedPhase } from "./phase.ts";

Deno.test("feste Lieferphase wird angenommen", () => {
  assertEquals(requestedPhase("in_production"), { ok: true, phase: "in_production" });
});
Deno.test("fehlende Phase nutzt die gespeicherte", () => {
  assertEquals(requestedPhase(undefined), { ok: true, phase: null });
  assertEquals(requestedPhase(""), { ok: true, phase: null });
});
Deno.test("freier Text als Phase wird abgelehnt", () => {
  assertEquals(requestedPhase("Bitte überweisen Sie an IBAN DE00"), { ok: false });
  assertEquals(requestedPhase("constructor"), { ok: false });
  assertEquals(requestedPhase({ a: 1 }), { ok: false });
});
