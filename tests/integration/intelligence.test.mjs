import assert from "node:assert/strict";
import { after, test } from "node:test";
import { dayBack, openRetail, today } from "../support/retail.mjs";

const s = await openRetail("intel");
after(() => s.close());
const { runForecast, latestRun, lateRecords } = await import("@/lib/intelligence/run");
const { loadDataset } = await import("@/lib/intelligence/data");
const { loadPlan, groupForecasts } = await import("@/lib/intelligence/plan");
const { listAlerts, setAlert } = await import("@/lib/intelligence/alerts");
const { IntelRun, IntelForecast, IntelAlert, OfflineOperation, PurchaseOrder, Inventory } = s;
const MAIN = String(s.main._id);
const SECOND = String(s.second._id);
const P = s.products;
const find = (plan, article) => plan.products.find((p) => p.article === article);

test("the records are cleaned the way the documentation says", async () => {
  const v = P.RUN1.v["8B"];
  const before = await loadDataset({ id: s.alpha._id });
  const cellOf = (l) => l.data.products.find((p) => p.id === P.RUN1.id).cells.find((c) => c.variant === String(v._id) && c.branch === MAIN);
  const kept = s.bill(P.RUN1, v, 2, dayBack(5));
  const cancelled = s.bill(P.RUN1, v, 3, dayBack(6));
  const swapped = s.bill(P.RUN1, v, 1, dayBack(7));
  const refunded = s.bill(P.RUN1, v, 1, dayBack(8));
  s.bill(P.RUN1, v, 9, today);
  s.back(cancelled, "cancellation", dayBack(4), "cancelled");
  s.back(swapped, "exchange", dayBack(3));
  s.back(refunded, "return", dayBack(2));
  await s.flush();
  const now = await loadDataset({ id: s.alpha._id });
  const [a, b] = [cellOf(before), cellOf(now)];
  const sum = (l, k) => l.reduce((n, x) => n + x[k], 0);
  assert.equal(sum(b.sold, 1) - sum(a.sold, 1), 7, "today's bill is left out");
  assert.equal(sum(b.undone, 2) - sum(a.undone, 2), 4, "cancelled 3 and exchanged 1; the refunded pair stays as demand");
  const at = (n) => now.data.days - n;
  assert.deepEqual(b.undone.at(-1).slice(0, 2).length, 2);
  assert.ok(b.undone.some(([d, k, q]) => d === at(6) && k === at(4) && q === 3));
  assert.equal(now.to, dayBack(1));
  assert.equal(now.data.start, today);
  assert.ok(kept);
  // Only this shop.
  const other = await loadDataset({ id: s.beta._id });
  assert.equal(other.data.products.length, 0);
  assert.equal(other.counts.bills, 0);
});

test("days without stock are found from the stock history", async () => {
  const v = P.WALK9.v["7B"];
  s.move(P.WALK9, v, s.main, dayBack(50), 40, 0);
  s.move(P.WALK9, v, s.main, dayBack(30), 0, 12);
  await s.flush();
  const { data } = await loadDataset({ id: s.alpha._id });
  const c = data.products.find((p) => p.id === P.WALK9.id).cells.find((x) => x.variant === String(v._id) && x.branch === MAIN);
  assert.deepEqual(c.out, [[data.days - 49, data.days - 30]]);
});

let run;
test("a run stores results, its own tests and the data they rest on", async () => {
  const r = await runForecast(s.alpha._id, "manual", { id: s.ctx.userId, name: "Test Owner" });
  assert.equal(r.code, "done", r.message);
  run = await latestRun(s.alpha._id);
  assert.equal(run.to, dayBack(1));
  assert.ok(run.counts.bills > 500);
  assert.equal(run.counts.products, 14);
  assert.ok(run.tests.shop.enough && run.tests.steady.enough);
  assert.ok(run.tests.shop.score[2].wape < 0.4, `shop error ${run.tests.shop.score[2].wape}`);
  assert.ok(run.replays.choose > run.replays.check && run.replays.check >= 3);
  assert.equal(await IntelForecast.countDocuments({ runId: run._id, level: "product" }), 14);
  assert.equal(await IntelForecast.countDocuments({ shopId: s.beta._id }), 0);
  console.log(`# ${run.counts.bills} made-up bills, ${run.ms} ms`);
});

test("only one calculation runs at a time, and a visit does not repeat a fresh one", async () => {
  assert.equal((await runForecast(s.alpha._id, "visit")).code, "fresh");
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => runForecast(s.alpha._id, "manual")));
  const codes = [a, b, c].map((x) => x.code).sort();
  assert.deepEqual(codes.filter((x) => x === "done").length >= 1 && codes.includes("busy"), true, codes.join());
  assert.equal(await IntelRun.countDocuments({ shopId: s.alpha._id, status: "running" }), 0);
  // A run that died keeps nobody waiting.
  await IntelRun.create({ shopId: s.alpha._id, status: "running", trigger: "manual", engine: "1", startedAt: new Date(Date.now() - 36e5), cutoff: new Date(), leaseUntil: new Date(Date.now() - 1000) });
  assert.equal((await runForecast(s.alpha._id, "manual")).code, "done");
  assert.equal(await IntelRun.countDocuments({ shopId: s.alpha._id, error: "stopped" }), 1);
  assert.equal((await IntelForecast.distinct("runId", { shopId: s.alpha._id })).length, 2, "only the last two results are kept");
  run = await latestRun(s.alpha._id);
});

test("each product gets the kind of answer its records allow", async () => {
  const plan = await loadPlan(s.ctx);
  const runner = find(plan, "RUN1");
  assert.equal(runner.state, "evaluated");
  assert.ok(runner.ranges[2].guess > 25 && runner.ranges[2].guess < 62, `1.4 a day is 42 in 30 days, got ${runner.ranges[2].guess}`);
  assert.ok(runner.ranges[2].low < runner.ranges[2].guess && runner.ranges[2].high > runner.ranges[2].guess);
  const fresh = find(plan, "NEW1");
  assert.equal(fresh.state, "basic");
  assert.equal(fresh.source, "category");
  assert.ok(fresh.missing.some((m) => /days of history/.test(m)));
  const solo = find(plan, "SOLO1");
  assert.equal(solo.state, "none");
  assert.equal(solo.ranges.length, 0);
  assert.equal(solo.buy, 0);
  assert.equal(solo.change, null);
});

test("what to buy follows the stated sum and stops for what does not sell", async () => {
  const plan = await loadPlan(s.ctx);
  const runner = find(plan, "RUN1");
  const best = runner.cells.find((c) => c.size === "8" && c.b === MAIN);
  assert.equal(best.stock, 0);
  assert.equal(best.advice.risk, "out");
  assert.equal(best.advice.buy, Math.max(0, Math.round(best.advice.demand + best.advice.safety - best.advice.have - best.incoming)));
  assert.ok(best.advice.buy > 0);
  assert.ok(runner.cells.filter((c) => c.b === SECOND).every((c) => c.advice.buy === 0), "Second has plenty");
  const old = find(plan, "OLD1");
  assert.equal(old.risk.level, "dead");
  assert.equal(old.buy, 0);
  assert.ok(old.risk.reasons.every((r) => r.text && typeof r.points === "number"));
  assert.ok(find(plan, "RISE1").change > 0.2);
  assert.equal(find(plan, "WALK5").returns.high, true);
  assert.equal(find(plan, "WALK1").returns.high, false);
});

test("orders on the way, waiting offline bills and offline holds each count once", async () => {
  const v = P.RUN1.v["8B"];
  const at = async () => find(await loadPlan(s.ctx, { product: P.RUN1.id }), "RUN1").cells.find((c) => c.v === String(v._id) && c.b === MAIN);
  const before = await at();
  const order = await PurchaseOrder.collection.insertOne({ shopId: s.alpha._id, branchId: s.main._id, number: "PO-T1", requestKey: s.token(), supplierId: s.id(), status: "partial", orderDate: dayBack(2), lines: [{ variantId: v._id, productId: s.id(), quantity: 6, receivedQty: 3, rejectedQty: 1 }] });
  assert.equal((await at()).incoming, 2);
  assert.equal((await at()).advice.buy, Math.max(0, before.advice.buy - 2));
  await PurchaseOrder.collection.updateOne({ _id: order.insertedId }, { $set: { status: "cancelled" } });
  assert.equal((await at()).incoming, 0);
  await PurchaseOrder.collection.updateOne({ _id: order.insertedId }, { $set: { status: "draft" } });
  assert.equal((await at()).incoming, 0, "a draft order is not on its way");

  await Inventory.updateOne({ branchId: s.main._id, variantId: v._id }, { $set: { quantity: 10, offlineHolds: [{ d: s.id(), n: 4 }] } });
  const held = await at();
  assert.deepEqual([held.stock, held.held, held.advice.have], [10, 4, 10], "set aside for a counter of this branch is still this branch's stock");
  await OfflineOperation.collection.insertOne({ shopId: s.alpha._id, operationId: "op1", reference: "OFF-1", branchId: s.main._id, status: "received", payload: { lines: [{ item: { variantId: String(v._id) }, quantity: 3 }] }, createdAt: new Date() });
  const waiting = await at();
  assert.deepEqual([waiting.waiting, waiting.advice.have], [3, 7]);
  assert.equal((await loadPlan(s.ctx)).fresh.waiting, 1);
  await OfflineOperation.collection.updateOne({ operationId: "op1" }, { $set: { status: "synced" } });
  await Inventory.updateOne({ branchId: s.main._id, variantId: v._id }, { $set: { quantity: 0, offlineHolds: [] } });
});

test("moves are only suggested from spare pairs that are not held offline", async () => {
  const v = P.RUN1.v["8B"];
  const moves = async () => find(await loadPlan(s.ctx, { product: P.RUN1.id }), "RUN1").moves.filter((m) => m.v === String(v._id));
  const [m] = await moves();
  assert.deepEqual([m.from, m.to], [SECOND, MAIN]);
  assert.ok(m.quantity > 0 && m.quantity < 30);
  await Inventory.updateOne({ branchId: s.second._id, variantId: v._id }, { $set: { offlineHolds: [{ d: s.id(), n: 29 }] } });
  assert.equal((await moves()).length, 0);
  await Inventory.updateOne({ branchId: s.second._id, variantId: v._id }, { $set: { offlineHolds: [] } });
});

test("a manager sees only their branch, and no costs", async () => {
  const manager = await s.as("manager");
  const plan = await loadPlan(manager);
  assert.equal(plan.whole, false);
  assert.equal(plan.costs, false);
  assert.ok(plan.products.every((p) => p.cells.every((c) => c.b === MAIN)));
  assert.ok(plan.products.every((p) => p.weekly === null && p.buyCost === null && p.stockCost === null && p.moves.length === 0));
  const whole = find(await loadPlan(s.ctx), "RUN1");
  const mine = find(plan, "RUN1");
  assert.ok(mine.sold91 < whole.sold91);
  assert.ok(mine.ranges[2].guess < whole.ranges[2].guess);
  assert.equal(find(await loadPlan(manager, { branch: SECOND }), "RUN1").stock, mine.stock, "asking for another branch gives their own");
  assert.deepEqual(await groupForecasts(manager, run._id, "shop"), []);
  assert.deepEqual((await groupForecasts(manager, run._id, "branch")).map((d) => d.key), [MAIN]);
  assert.equal((await loadPlan(s.ctx)).costs, true);
  assert.ok(whole.buyCost > 0);
  const list = await listAlerts(manager, { limit: 200 });
  assert.ok(list.items.length > 0 && list.items.every((a) => a.branch === "Main"));
  const theirs = await listAlerts(s.ctx, { type: "dead", limit: 200 });
  assert.equal((await setAlert(manager, theirs.items[0].id, "dismissed", "M")).ok, false);
});

test("another shop sees nothing of this one", async () => {
  const other = await s.as("other");
  const plan = await loadPlan(other, { product: P.RUN1.id });
  assert.equal(plan.products.length, 0);
  assert.equal((await listAlerts(other)).total, 0);
  const mine = (await listAlerts(s.ctx)).items[0];
  assert.equal((await setAlert(other, mine.id, "resolved", "x")).ok, false);
});

test("alerts are raised once, stay dismissed, and clear by themselves", async () => {
  const all = await listAlerts(s.ctx, { limit: 200 });
  const kinds = new Set(all.items.map((a) => a.type));
  for (const k of ["shortage", "dead", "returns", "imbalance"]) assert.ok(kinds.has(k) || (k === "shortage" && kinds.has("size_gap")), `${k} missing from ${[...kinds]}`);
  for (const a of all.items) assert.ok(a.title && a.why && a.action && a.period && a.dataAsOf, JSON.stringify(a));
  assert.equal(await IntelAlert.countDocuments({ shopId: s.alpha._id }), new Set((await IntelAlert.find({ shopId: s.alpha._id }).lean()).map((a) => a.key)).size);
  const dead = all.items.find((a) => a.type === "dead" && a.title.includes("Old Boot"));
  assert.equal((await setAlert(s.ctx, dead.id, "dismissed", "Test Owner")).ok, true);
  await runForecast(s.alpha._id, "manual");
  assert.equal((await IntelAlert.findById(dead.id).lean()).status, "dismissed");
  const returns = all.items.find((a) => a.type === "returns");
  await s.SalesReturn.collection.deleteMany({ shopId: s.alpha._id, kind: "return" });
  await runForecast(s.alpha._id, "manual");
  assert.equal((await IntelAlert.findById(returns.id).lean()).status, "cleared");
});

test("late offline bills make an existing forecast say so", async () => {
  const latest = await latestRun(s.alpha._id);
  assert.equal(await lateRecords(s.alpha._id, latest), 0);
  s.bill(P.RUN1, P.RUN1.v["9B"], 1, dayBack(2), s.main, { recorded: new Date() });
  await s.flush();
  assert.equal(await lateRecords(s.alpha._id, latest), 1);
  const plan = await loadPlan(s.ctx);
  assert.equal(plan.fresh.stale, true);
  assert.match(plan.fresh.why.join(" "), /arrived after/);
});

test("an earlier forecast is checked against what was sold", async () => {
  const past = await latestRun(s.alpha._id);
  await IntelRun.updateOne({ _id: past._id }, { $set: { to: dayBack(8), startedAt: new Date(Date.now() - 8 * 864e5) } });
  await runForecast(s.alpha._id, "manual");
  const { check } = await latestRun(s.alpha._id);
  assert.equal(check.from, dayBack(7));
  assert.equal(check.to, dayBack(1));
  const week = await s.Sale.aggregate([{ $match: { shopId: s.alpha._id, date: { $gte: dayBack(7), $lte: dayBack(1) } } }, { $unwind: "$lines" }, { $group: { _id: null, n: { $sum: "$lines.quantity" } } }]);
  assert.equal(check.real, week[0].n - 4, "less the cancelled and exchanged pairs");
});

test("a shop with no records gets no invented forecast", async () => {
  const r = await runForecast(s.beta._id, "manual");
  assert.equal(r.code, "done");
  const other = await s.as("other");
  const [shop] = await groupForecasts(other, (await latestRun(s.beta._id))._id, "shop");
  assert.equal(shop.state, "none");
  assert.deepEqual(shop.ranges, []);
});

test("the assistant reads the same results, for the same people", async () => {
  const { runTool, toolSpecs } = await import("@/lib/ai/tools");
  const read = async (ctx, name, input) => JSON.parse((await runTool(ctx, name, input)).content);
  const plan = await loadPlan(s.ctx);
  const f = await read(s.ctx, "demand_forecast", { product: "RUN1" });
  assert.equal(f.expected, `${Math.round(find(plan, "RUN1").ranges[2].guess)} pairs`);
  assert.match(f.likely_range, /^\d+ to \d+ pairs$/);
  assert.match(f.must_mention.join(" "), /estimate/);
  const none = await read(s.ctx, "demand_forecast", { product: "SOLO1" });
  assert.ok(!none.expected && /No forecast/.test(none.result) && /Missing/.test(none.must_mention.join(" ")));
  const order = await read(s.ctx, "stock_advice", { topic: "order" });
  assert.equal(Number(order.figures["Pairs to order"]), plan.products.reduce((n, p) => n + p.buy, 0));
  assert.ok(order.figures["Estimated cost"]);
  assert.match((await read(s.ctx, "stock_advice", { topic: "dead" })).table.rows[0][0], /OLD1/);
  assert.match((await read(s.ctx, "sales_summary", { from: "2099-01-01", to: "2099-01-07" })).problem, /demand_forecast/);
  const manager = await s.as("manager");
  const theirs = JSON.stringify([await read(manager, "stock_advice", { topic: "order" }), await read(manager, "stock_advice", { topic: "dead" }), await read(manager, "demand_forecast", {})]);
  assert.doesNotMatch(theirs, /₹|[Cc]ost|Second/);
  assert.match((await read(manager, "demand_forecast", { branch: "Second" })).problem, /no branch/);
  const staff = await s.as("staff");
  assert.ok(!toolSpecs(staff).some((t) => /demand_forecast|stock_advice/.test(t.name)));
  assert.match((await read(staff, "demand_forecast", {})).problem, /role/);
  const other = await s.as("other");
  assert.doesNotMatch(JSON.stringify(await read(other, "stock_advice", { topic: "order" })), /RUN1|Stride/);
  await s.as("owner");
});

test("a suggestion fills in the order and transfer forms, from this shop's records only", async () => {
  const { suggestedEntries } = await import("@/lib/purchases/queries");
  const { suggestedLines } = await import("@/lib/inventory/stock");
  const v = String(P.RUN1.v["8B"]._id);
  const orders = await s.PurchaseOrder.countDocuments();
  const [e] = await suggestedEntries(s.ctx, [{ variantId: v, quantity: 8 }, { variantId: String(s.id()), quantity: 3 }], MAIN);
  assert.deepEqual(e.qty, { [v]: "8" });
  const [l] = await suggestedLines(s.ctx, SECOND, [{ variantId: v, quantity: 9999 }]);
  assert.equal(l.quantity, l.available, "never more than is free");
  const other = await s.as("other");
  assert.deepEqual(await suggestedEntries(other, [{ variantId: v, quantity: 8 }], MAIN), []);
  assert.deepEqual(await suggestedLines(other, SECOND, [{ variantId: v, quantity: 1 }]), []);
  assert.equal(await s.PurchaseOrder.countDocuments(), orders, "nothing was ordered");
  await s.as("owner");
});

test("returns are counted with their reasons and never name a customer", async () => {
  const { loadReturns } = await import("@/lib/intelligence/returns");
  const sale = s.bill(P.WALK5, P.WALK5.v["8B"], 1, dayBack(20));
  s.back(sale, "return", dayBack(18), "size");
  await s.flush();
  const r = await loadReturns(s.ctx);
  assert.equal(r.products.find((p) => p.article === "WALK5").returned, 1);
  assert.doesNotMatch(JSON.stringify(r), /customer|mobile/i);
});

test("the nightly round needs its secret and tells only counts", async () => {
  const { GET } = await import("@/app/api/cron/forecasts/route");
  const call = (auth) => GET(new Request("http://x/api/cron/forecasts", { headers: auth ? { authorization: auth } : {} }));
  delete process.env.CRON_SECRET;
  assert.equal((await call("Bearer undefined")).status, 401);
  process.env.CRON_SECRET = "short";
  assert.equal((await call("Bearer short")).status, 401);
  process.env.CRON_SECRET = "a-long-enough-secret-for-tests";
  assert.equal((await call()).status, 401);
  assert.equal((await call("Bearer wrong")).status, 401);
  await IntelRun.updateMany({}, { $set: { startedAt: new Date(Date.now() - 864e5) } });
  const body = await (await call("Bearer a-long-enough-secret-for-tests")).json();
  assert.deepEqual(body, { ok: true, due: 2, done: 2, failed: 0, left: 0 });
  assert.equal((await (await call("Bearer a-long-enough-secret-for-tests")).json()).due, 0);
  delete process.env.CRON_SECRET;
  const { platformIntel } = await import("@/lib/intelligence/schedule");
  const h = await platformIntel();
  assert.equal(h.shops, 2);
  assert.doesNotMatch(JSON.stringify(h), /[a-f0-9]{24}|Alpha/);
});
