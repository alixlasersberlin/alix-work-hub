import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { geocodeAddress } from "./geocode.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.test("uses OpenRouteService first when a key is present", async () => {
  const calls: string[] = [];
  const fetchFn = ((url: string) => {
    calls.push(url);
    return Promise.resolve(json({ features: [{ geometry: { coordinates: [13.4, 52.5] }, properties: { layer: "address" } }] }));
  }) as unknown as typeof fetch;
  const res = await geocodeAddress("Alexanderplatz 1, Berlin", { orsApiKey: "k", fetchFn });
  assertEquals(res, [13.4, 52.5]);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].startsWith("https://api.openrouteservice.org/geocode/search"), true);
});

Deno.test("falls back to Photon when OpenRouteService refuses", async () => {
  const fetchFn = ((url: string) =>
    Promise.resolve(
      url.includes("openrouteservice")
        ? json({ error: "forbidden" }, 403)
        : json({ features: [{ geometry: { coordinates: [11.5, 48.1] }, properties: { type: "house" } }] }),
    )) as unknown as typeof fetch;
  assertEquals(await geocodeAddress("Marienplatz, München", { orsApiKey: "k", fetchFn }), [11.5, 48.1]);
});

Deno.test("returns null when both services block (403)", async () => {
  const fetchFn = (() => Promise.resolve(json({}, 403))) as unknown as typeof fetch;
  assertEquals(await geocodeAddress("Irgendwo", { orsApiKey: "k", fetchFn }), null);
});

Deno.test("rejects too coarse matches only when requested", async () => {
  const fetchFn = (() =>
    Promise.resolve(json({ features: [{ geometry: { coordinates: [10, 51] }, properties: { layer: "country" } }] }))) as unknown as typeof fetch;
  assertEquals(await geocodeAddress("Deutschland", { orsApiKey: "k", fetchFn, rejectCoarse: true }), null);
  assertEquals(await geocodeAddress("Deutschland", { orsApiKey: "k", fetchFn }), [10, 51]);
});
