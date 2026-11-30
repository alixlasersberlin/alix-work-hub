import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { forChannel, groupBy, syncAllowed, syncScope } from "./bundle.ts";

const APEX = "e32852b4-0148-4e72-9930-271d70b0dc68";
const OTHER = "88f875aa-5b67-471a-a226-ff46ca4aec41";
const pilot = (ch: string) => ({ emergency_stopped: false, revision: 1, channels: { [ch]: { mode: "pilot" as const, pilot_product_id: APEX } } });

for (const ch of ["de", "com"]) {
  Deno.test(`${ch}: every published active device may sync, even with emergency stop or missing gate`, () => {
    assertEquals(syncAllowed(pilot(ch), ch, APEX), true);
    assertEquals(syncAllowed(pilot(ch), ch, OTHER), true);
    assertEquals(syncAllowed({ ...pilot(ch), emergency_stopped: true }, ch, OTHER), true);
    assertEquals(syncAllowed(null, ch, APEX), true);
    assertEquals(syncScope(null, ch, "Apex"), { governed: true, mode: "full", emergency_stopped: false, pilot_product_id: null });
  });
}

Deno.test("non-governed channels keep legacy behaviour", () => {
  assertEquals(syncAllowed(pilot("de"), "dubai", APEX), null);
  assertEquals(syncScope(pilot("de"), "at", null), { governed: false });
});

Deno.test("channel filter and grouping match existing subroutes", () => {
  const rows = [{ product_id: "a", channels: [] }, { product_id: "a", channels: ["com"] }, { product_id: "b", channels: ["de"] }];
  assertEquals(forChannel(rows, "de").length, 2);
  assertEquals(Object.keys(groupBy(forChannel(rows, "com"), "product_id")), ["a"]);
});

import { offlineEntry } from "./bundle.ts";
const base = { id: APEX, alix_product_id: "Apex", slug: "apex", updated_at: "2026-11-27T10:00:00Z" };
for (const ch of ["de", "com"]) {
  Deno.test(`${ch}: offline entry separates switched-off from unreleased and always allows removal`, () => {
    const off = offlineEntry({ ...base, status: "published" }, ch, pilot(ch), null);
    assertEquals([off.state, off.online, off.sync_allowed, off.product_version], ["offline", false, true, base.updated_at]);
    assertEquals(offlineEntry({ ...base, status: "draft" }, ch, pilot(ch), "v7").state, "not_released");
    assertEquals(offlineEntry({ ...base, id: OTHER, status: "published" }, ch, { ...pilot(ch), emergency_stopped: true }, null).sync_allowed, true);
  });
}
Deno.test("offline entry carries no public content fields", () => {
  const e = offlineEntry({ ...base, status: "published" }, "de", null, null) as Record<string, unknown>;
  for (const f of ["name", "hero_image_url", "media", "price_public", "long_description"]) assertEquals(f in e, false);
});
