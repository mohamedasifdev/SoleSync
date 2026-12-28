/** The arithmetic of Retail Intelligence, on MADE-UP demand whose truth is known. It proves the code, not how well a real shop is forecast. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyRidge, estimate, features, fitRidge, HORIZONS, METHODS, rate, rangeOf, ROUGH, score, spreadOf } from "@/lib/intelligence/models";
import { forecast } from "@/lib/intelligence/engine";
import { advise, atLeast, balance, leadTime, paceChange, pairsToBuy, stockRisk, unusual } from "@/lib/intelligence/decisions";
import { itemsText, MAX_LINK_ITEMS, orderHref, parseItems, transferHref } from "@/lib/intelligence/links";
import { addRanges, guessText, rangeText, riskText } from "@/lib/intelligence/views";
import { eventSchema, intelOf } from "@/lib/intelligence/settings";
import { madeUp, random } from "../support/demand.mjs";

const PLAIN = Object.keys(METHODS).filter((m) => m !== "ridge");
const days = (n, f) => ({ y: Float64Array.from({ length: n }, (_, i) => f(i)), a: new Float64Array(n).fill(1), from: 0, to: n });
const LIMITS = { newDays: 30, idleDays: 60, deadDays: 120, overstockDays: 90, overstockPairs: 10 };

test("no method sees a day after its own", () => {
  const r = random(4);
  const h = days(400, () => r.poisson(3));
  const cut = { ...h, to: 250 };
  const later = { ...cut, y: Float64Array.from(h.y, (x, i) => (i >= 250 ? 999 : x)), a: Float64Array.from(h.a, (x, i) => (i >= 250 ? 0 : x)) };
  for (const m of PLAIN) for (const n of HORIZONS) assert.equal(estimate(m, cut, n), estimate(m, later, n), `${m} ${n}`);
  const x = { year: 0.4, discount: 0, age: 200, category: 0, price: 0 };
  assert.deepEqual(features(cut, 30, x), features(later, 30, x));
});

test("days without stock are not read as days without demand", () => {
  const h = days(91, (i) => (i % 2 ? 0 : 4));
  for (let i = 0; i < 91; i++) h.a[i] = i % 2 ? 0 : 1;
  assert.ok(Math.abs(rate(h, 28) - 4) < 0.6, String(rate(h, 28)));
});

test("steady demand is met and a flat zero stays zero", () => {
  for (const m of PLAIN) {
    const e = estimate(m, days(420, () => 2), 30);
    assert.ok(e === null || Math.abs(e - 2) < 0.2, `${m} ${e}`);
    const z = estimate(m, days(420, () => 0), 30);
    assert.ok(z === null || z < 0.02, `${m} ${z}`);
  }
});

test("scores are what their names say", () => {
  const s = score([{ guess: 10, real: 8 }, { guess: 4, real: 10 }]);
  assert.equal(s.mae, 4);
  assert.ok(Math.abs(s.rmse - Math.sqrt(20)) < 1e-9);
  assert.ok(Math.abs(s.wape - 8 / 18) < 1e-9);
  assert.ok(Math.abs(s.bias + 4 / 18) < 1e-9);
  assert.equal(score([]).wape, null);
});

test("a range is never narrower than chance, nor below zero", () => {
  const sure = spreadOf(Array.from({ length: 60 }, () => ({ guess: 10, real: 10 })));
  const r = rangeOf(10, sure);
  assert.ok(r.low < 8 && r.high > 12, JSON.stringify(r));
  assert.ok(rangeOf(0.2, ROUGH).low >= 0);
});

test("the trained method learns a known rule, and stays with the starting rule when it cannot", () => {
  const r = random(9);
  const row = () => {
    const [r7, r28, r91] = [r.next() * 3, r.next() * 3, r.next() * 3];
    return [r7, r28, r91, r.next() - 0.5, r.next() - 0.5, 0, 0, 0, 0];
  };
  const truth = (f) => 0.8 * f[1] + 0.2 * f[2] + 0.5 * f[3];
  const rows = Array.from({ length: 6000 }, row).map((f) => ({ f, y: truth(f), w: 1 }));
  const beta = fitRidge(rows, 0.1);
  const f = row();
  assert.ok(Math.abs(applyRidge(beta, f) - truth(f)) < 0.1, `${applyRidge(beta, f)} ${truth(f)}`);
  assert.equal(fitRidge(rows.slice(0, 119)), null);
  assert.equal(applyRidge(beta, [0, 0, 0, -9, 0, 0, 0, 0, 0]), 0, "never below zero");
});

test("steady sellers are forecast within reach of the truth, and tested on weeks not used to choose", () => {
  const f = forecast(madeUp({ days: 420, products: Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, rate: () => 0.6 + i * 0.1 })), seed: 3 }));
  const real = 12 * (0.6 + 0.55) * 30;
  assert.ok(Math.abs(f.shop.ranges[2].guess - real) / real < 0.15, `${f.shop.ranges[2].guess} for ${real}`);
  assert.equal(f.shop.state, "evaluated");
  assert.ok(f.replays.choose > 0 && f.replays.check > 0);
  const t = f.tests.shop;
  assert.ok(t.enough && t.score[2].wape < 0.25 && t.score[2].windows > 0);
  assert.ok(t.inside[2] >= 0.6, String(t.inside[2]));
  // The sizes add up to the product.
  for (const p of f.products) assert.ok(Math.abs(p.cells.reduce((n, c) => n + c.r, 0) * 30 - p.ranges[2].guess) / p.ranges[2].guess < 0.35, p.key);
});

test("a season seen once before is expected again", () => {
  const wave = (d) => 2 + 1.6 * Math.sin((d / 365) * 2 * Math.PI);
  const f = forecast(madeUp({ days: 730, products: Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, rate: (d) => wave(d) * 0.7 })), seed: 5 }));
  const real = Array.from({ length: 30 }, (_, i) => wave(730 + i) * 0.7 * 10).reduce((a, b) => a + b, 0);
  const flat = f.tests.shop.base[2].wape;
  assert.ok(f.tests.shop.score[2].wape <= flat + 0.02, `${f.tests.shop.score[2].wape} against ${flat}`);
  assert.ok(Math.abs(f.shop.ranges[2].guess - real) / real < 0.35, `${f.shop.ranges[2].guess} for ${real}`);
});

test("new, rare and never sold products get an honest answer", () => {
  const f = forecast(
    madeUp({
      days: 300, seed: 6,
      products: [...Array.from({ length: 8 }, (_, i) => ({ id: `w${i}`, rate: () => 0.8 })), { id: "new", rate: () => 0.8, from: 290 }, { id: "rare", rate: () => 0.03 }, { id: "alone", rate: () => 0, from: 290, category: "clogs" }],
    }),
  );
  const of = (k) => f.products.find((p) => p.key === k);
  assert.equal(of("new").state, "basic");
  assert.ok(["blend", "category"].includes(of("new").source) && of("new").ranges.length === 3);
  assert.equal(of("alone").state, "none");
  assert.deepEqual(of("alone").ranges, []);
  assert.ok(of("alone").missing.length > 0);
  assert.ok(of("rare").ranges.length === 0 || of("rare").ranges[2].guess < 1.5);
  const empty = forecast(madeUp({ days: 0, products: [] }));
  assert.equal(empty.shop.state, "none");
});

test("the owner's example: 18 expected and 5 in reserve, 12 there and 3 coming, is 8 to buy", () => {
  assert.equal(pairsToBuy({ demand: 18, safety: 5, available: 12, incoming: 3 }), 8);
  assert.equal(pairsToBuy({ demand: 4, safety: 2, available: 12, incoming: 0 }), 0);
});

test("buying counts every pair once", () => {
  const base = { perDay: 1, back: 0, stock: 5, waiting: 0, incoming: 0, minimum: 0, lead: 7, cover: 14, spread: ROUGH };
  const a = advise(base);
  assert.equal(a.buy, Math.round(21 + a.safety - 5));
  assert.equal(a.orderIn, 0);
  assert.equal(advise({ ...base, waiting: 2 }).buy, a.buy + 2, "pairs already billed offline are gone");
  assert.ok(advise({ ...base, incoming: 5 }).buy <= a.buy - 5);
  assert.equal(advise({ ...base, stock: 60 }).buy, 0);
  assert.ok(advise({ ...base, stock: 60 }).orderIn > 30);
  assert.equal(advise({ ...base, stock: 0 }).risk, "out");
  assert.equal(advise({ ...base, minimum: 25 }).safety, 25, "the owner's minimum holds");
  assert.equal(advise({ ...base, perDay: 0 }).buy, 0);
  assert.ok(advise({ ...base, back: 0.3 }).buy < a.buy, "what comes back need not be bought");
  assert.equal(leadTime([5]), null);
  assert.equal(leadTime([5, 9, 400]), 9);
});

test("pairs move only from what a branch would not sell itself", () => {
  const at = (branch, free, perDay, buy = 0) => ({ branch, free, perDay, safety: 2, buy, incoming: 0 });
  assert.deepEqual(balance([at("a", 0, 1, 10), at("b", 40, 0.2)], 30), [{ from: "b", to: "a", quantity: 10, leaves: 150 }]);
  assert.deepEqual(balance([at("a", 0, 1, 10), at("b", 20, 1)], 30), []);
  assert.equal(balance([at("a", 0, 1, 10), at("b", 11, 0), at("c", 0, 1, 10)], 30).reduce((n, m) => n + m.quantity, 0), 9, "nothing is promised twice");
});

test("slow stock needs signs, and new or seasonal stock is told apart", () => {
  const f = { pairs: 30, age: 300, sinceSale: 200, sold28: 0, sold91: 0, lastYear: 0, perDay: 0, discounted: 0, returnsHigh: false, sizesIn: 5, sizes: 5 };
  assert.equal(stockRisk(f, LIMITS).level, "dead");
  assert.ok(stockRisk(f, LIMITS).reasons.every((r) => r.text));
  assert.equal(stockRisk({ ...f, age: 10, sinceSale: null }, LIMITS).level, "none");
  assert.equal(stockRisk({ ...f, pairs: 0 }, LIMITS).level, "none");
  const season = stockRisk({ ...f, lastYear: 12 }, LIMITS);
  assert.ok(season.seasonal && season.points < stockRisk(f, LIMITS).points);
  const selling = stockRisk({ ...f, sinceSale: 1, sold28: 12, sold91: 40, perDay: 0.45 }, LIMITS);
  assert.equal(selling.level, "none", "old shoes that sell are no problem");
});

test("a change of pace or a return rate has to be more than chance", () => {
  assert.equal(paceChange(3, 4, 1), null);
  assert.equal(paceChange(12, 24, 1), null);
  assert.ok(paceChange(40, 24, 1) > 1);
  assert.ok(paceChange(1, 60, 1) < -0.8);
  assert.equal(paceChange(1, 60, 0.4), null, "it could not be bought");
  assert.equal(unusual(2, 5, 0.02), false);
  assert.equal(unusual(25, 170, 0.012), true);
  assert.ok(atLeast(2, 3) < 0.4);
});

test("suggestions travel in an address, and nothing else does", () => {
  const [a, b] = ["a".repeat(24), "b".repeat(24)];
  const items = [{ variantId: a, quantity: 5 }, { variantId: b, quantity: 12 }];
  assert.deepEqual(parseItems(itemsText(items)), items);
  assert.deepEqual(parseItems(`${a}:0,${a}:-3,x:4,${b}:99999,<script>:1`), []);
  assert.deepEqual(parseItems(undefined), []);
  assert.equal(parseItems(Array.from({ length: 300 }, (_, i) => `${i.toString(16).padStart(24, "0")}:1`).join(",")).length, MAX_LINK_ITEMS);
  assert.ok(orderHref("s", { branchId: a, items }).startsWith("/w/s/purchases/orders/new?branch="));
  assert.ok(transferHref("s", { from: a, to: b, items }).includes(`to=${b}`));
});

test("words and sums for the screen", () => {
  assert.equal(guessText(0.4), "Less than 1");
  assert.equal(guessText(0), "0");
  assert.equal(rangeText({ guess: 3, low: 1.6, high: 4.2 }), "1 to 5");
  assert.equal(riskText("out", 11), "Some sizes finished");
  assert.equal(riskText("out", 0), "Out of stock");
  const one = [7, 15, 30].map((g) => ({ guess: g, low: g - 3, high: g + 4 }));
  const [sum] = addRanges([one, one, one, one]);
  assert.deepEqual([sum.guess, sum.low, sum.high], [28, 22, 36]);
  assert.deepEqual(addRanges([[]]), []);
});

test("saved choices are read with care", () => {
  assert.equal(intelOf(null).leadDays, 7);
  assert.equal(intelOf({ leadDays: 9999 }).leadDays, 7);
  assert.equal(intelOf({ pictures: "yes" }).pictures, false);
  assert.equal(eventSchema.safeParse({ name: "Sale", from: "2026-02-31", to: "2026-03-01" }).success, false);
  assert.equal(eventSchema.safeParse({ name: "Sale", from: "2026-03-02", to: "2026-03-01" }).success, false);
  assert.equal(eventSchema.safeParse({ name: "Village fair", from: "2027-01-10", to: "2027-01-14" }).success, true);
});
