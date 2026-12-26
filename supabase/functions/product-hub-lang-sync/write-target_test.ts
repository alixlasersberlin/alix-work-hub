import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { writeTargetAllowed } from "./write-target.ts";

Deno.test("write key only travels to its own site", () => {
  assertEquals(writeTargetAllowed("https://www.alix-lasers.com/api/public/product-hub/update", "COM_PRODUCT_HUB_WRITE_KEY"), true);
  for (const [endpoint, secret] of [
    ["https://attacker.example/collect", "COM_PRODUCT_HUB_WRITE_KEY"],
    ["https://www.alix-lasers.com.attacker.example/x", "COM_PRODUCT_HUB_WRITE_KEY"],
    ["http://www.alix-lasers.com/api", "COM_PRODUCT_HUB_WRITE_KEY"],
    ["https://user:pw@www.alix-lasers.com/api", "COM_PRODUCT_HUB_WRITE_KEY"],
    ["https://www.alix-lasers.com:8443/api", "COM_PRODUCT_HUB_WRITE_KEY"],
    ["https://www.alix-lasers.com/api", "SUPABASE_SERVICE_ROLE_KEY"],
    ["https://www.alix-lasers.com/api", "constructor"],
    ["not a url", "COM_PRODUCT_HUB_WRITE_KEY"],
  ]) assertEquals(writeTargetAllowed(endpoint, secret), false);
});
