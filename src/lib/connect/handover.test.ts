import { describe, expect, it } from "vitest";
import { handoverBroadcast, handoverRef } from "./handover";

const id = "11111111-1111-4111-8111-111111111111";
describe("A3 room handover", () => {
  it("shares only the record reference, never customer details", () => {
    const sent = handoverBroadcast("agent", { customer: { id, customer_name: "Synthetic", email: "s@example.invalid" } as never, focus_order: null });
    expect(sent).toEqual({ name: "agent", ref: { customer_id: id } });
    expect(JSON.stringify(sent)).not.toContain("Synthetic");
  });
  it("falls back to the order and refuses when nothing is loaded", () => {
    expect(handoverBroadcast("a", { customer: null, focus_order: { id } })).toEqual({ name: "a", ref: { order_id: id } });
    expect(handoverBroadcast("a", null)).toBeNull();
  });
  it("ignores malformed or legacy room messages", () => {
    for (const p of [null, {}, { ref: { customer_id: "x" } }, { context: { customer: { id } } }]) expect(handoverRef(p)).toBeNull();
  });
});
