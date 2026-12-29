import { describe, expect, it } from "vitest";
import { STEPS, guideState, moneyLine, plainReply, question, verdict } from "@/lib/guide";
const p = (x = {}) => ({ id: "p", title: "Brush", status: "ready", price: 25, unit_cost: 4, shipping_cost: 3, fee_percent: 2.9, fee_fixed: 0.3, ad_cost: 6, ...x }) as any, c = (x = {}) => ({ id: "c", product_id: "p", status: "draft", ...x }) as any;
describe("the six steps", () => {
  it("always has exactly one next step, in order", () => {
    expect(guideState({ guide: {} }, [p()], [], []).next).toBe("find"); const g = { guide: { product_id: "p" } }, ok = { guide: { product_id: "p", money_ok: "p" } };
    expect(guideState(g, [p()], [], []).next).toBe("money"); expect(guideState(ok, [p()], [], []).next).toBe("shop"); expect(guideState(ok, [p({ status: "simulated" })], [], []).next).toBe("ad"); expect(guideState(ok, [p({ status: "published" })], [c()], []).next).toBe("launch"); expect(guideState(ok, [p({ status: "published" })], [c({ status: "simulated" })], []).next).toBe("orders"); });
  it("sharing for free finishes the launch step, for that product only", () => { const l = [p({ status: "published" }), p({ id: "q", status: "published" })], g = { product_id: "p", money_ok: "p", launched: "p" }; expect(guideState({ guide: g }, l, [c()], []).next).toBe("orders"); expect(guideState({ guide: { ...g, launched: "q" } }, l, [c()], []).next).toBe("launch"); });
  it("starts over when the product was deleted", () => expect(guideState({ guide: { product_id: "gone", money_ok: "gone" } }, [p()], [], []).next).toBe("find"));
  it("judges money honestly", () => { expect(verdict(p())).toBe("yes"); expect(verdict(p({ price: 15 }))).toBe("little"); expect(verdict(p({ price: 9 }))).toBe("no"); expect(verdict(p({ unit_cost: 0 }))).toBe("unknown"); expect(moneyLine(p(), "USD")).toMatch(/can't promise/); });
});
describe("plain talk", () => {
  const empty = guideState({ guide: {} }, [], [], []), going = guideState({ guide: { product_id: "p" } }, [p()], [], []);
  it("handles the five example requests with and without a product", () => { for (const [t, a, b] of [["Find me something to sell.", "find", "find"], ["Build my store.", "find", "shop"], ["Make me an advertisement.", "find", "ad"], ["How much money could I make?", "find", "money"], ["What should I do next?", "find", "money"]]) { expect(plainReply(t, empty, 0, "USD").open, t).toBe(a); expect(plainReply(t, going, 0, "USD").open, t).toBe(b); } });
  it("picks up what people like", () => expect(plainReply("I want to sell dog stuff", empty, 0, "USD")).toMatchObject({ open: "find", kind: "pets" }));
  it("uses no business words on the main screens", () => { const words = JSON.stringify(STEPS) + JSON.stringify(["Build my store", "hello", "how much", "asdf"].map((t) => plainReply(t, going, 1, "USD"))); expect(words).not.toMatch(/supplier|margin|fulfil|campaign|integration|optimi|SEO|niche|ROAS|analytics|workspace/i); });
  it("asks about the exact amount in the request", () => { const q = question({ action_type: "issue_refund", amount: 12.5, currency: "USD", payload: { order: { order_number: "#1" } } } as any, false); expect(q.ask).toBe("Give back $12.50?"); expect(q.tell).toMatch(/can't undo/); });
});
