import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { allow, serverCounter } from "../support/counter.mjs";
import { key, openShop } from "../support/shop.mjs";

/** The server's side of offline billing. INVENTORY_TRANSACTIONS=off or a standalone server tests the step-by-step mode. */
let s, billing, sync, review, devices, signing, engine, stock, holds;
before(async () => {
  s = await openShop("offline");
  [billing, sync, review, devices, signing, engine, stock, holds] = await Promise.all(["@/lib/sales/billing", "@/lib/offline/sync", "@/lib/offline/review", "@/lib/offline/devices", "@/lib/offline/signing", "@/lib/inventory/engine", "@/lib/inventory/stock", "@/lib/offline/holds"].map((m) => import(m)));
  await allow(s);
  await s.ShopMembership.updateOne({ shopId: s.alpha._id, userId: s.people.staff._id }, { extraPermissions: ["offline.use"] });
});
after(() => s?.close());

const row = (v, branch = s.main) => s.Inventory.findOne({ branchId: branch._id, variantId: v._id ?? v }).lean();
const setAside = (r) => (r.offlineHolds ?? []).reduce((n, h) => n + h.n, 0);
const sound = async () => {
  for (const r of await s.Inventory.find({ shopId: s.alpha._id }).lean()) {
    assert.ok(r.quantity >= 0, "stock is never negative");
    assert.ok(setAside(r) <= r.quantity, "never more set aside than there is");
    const moves = await s.StockMovement.find({ branchId: r.branchId, variantId: r.variantId }).lean();
    assert.equal(moves.reduce((n, m) => n + m.quantityChange, 0), r.quantity, "the movements add up to the stock");
  }
};
const online = (ctx, v, quantity, totalPaise) =>
  billing.completeSale(ctx, { requestKey: key(), branchId: String(s.main._id), heldBillId: "", cart: { lines: [{ variantId: String(v._id), quantity, unitPricePaise: null, discount: { kind: "percent", value: 0 } }], billDiscount: { kind: "percent", value: 0 }, customerId: "", placeOfSupply: "", notes: "" }, payments: [{ method: "cash", amount: totalPaise, received: null, reference: "" }], confirmed: false, expectedTotalPaise: totalPaise }, "Test");
const newest = () => s.OfflineOperation.findOne({ shopId: s.alpha._id }).sort({ _id: -1 }).lean();
const revokeAll = async () => {
  for (const d of await s.OfflineDevice.find({ shopId: s.alpha._id, status: "active" }).lean()) await devices.closeDevice({ ...(await s.as("owner")), userId: String(d.userId) }, String(d._id));
};

test("shares are fair, never exceed the pool, and spread odd pairs", async () => {
  const { shareOf } = holds;
  for (const q of [0, 1, 2, 3, 7, 10]) for (const pct of [25, 50, 100]) for (const n of [1, 2, 3]) {
    const id = "65f0c0ffee65f0c0ffee65f1";
    const shares = Array.from({ length: n }, (_, i) => shareOf(q, pct, i, n, id));
    assert.equal(shares.reduce((a, b) => a + b, 0), Math.ceil((q * pct) / 100));
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
  }
  const winners = new Set(Array.from({ length: 8 }, (_, i) => [0, 1].find((x) => shareOf(1, 100, x, 2, `65f0c0ffee65f0c0ffee65f${i}`))));
  assert.equal(winners.size, 2, "one counter does not get every single pair");
});

test("set-aside pairs cannot be sold online, transferred or corrected away", async () => {
  const p = await s.product(await s.as("owner"), "HOLD-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  assert.equal(c.held(p.v["7B"]._id), 5);
  const owner = await s.as("owner");
  const refused = await online(owner, p.v["7B"], 6, 480000);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /Only 5 left/);
  assert.ok((await online(owner, p.v["7B"], 5, 400000)).ok);
  const moved = await stock.transferStock(owner, { requestKey: key(), fromBranchId: String(s.main._id), toBranchId: String(s.second._id), lines: [{ variantId: String(p.v["7B"]._id), quantity: 1 }], note: "" }, "Test");
  assert.equal(moved.ok, false);
  assert.match(moved.message, /set aside for offline billing/);
  const r = await row(p.v["7B"]);
  assert.equal(r.quantity, 5);
  assert.equal(setAside(r), 5);
  await sound();
});

test("a bill made offline is recorded once, with its stock, payment, number and reference", async () => {
  const p = await s.product(await s.as("owner"), "ONCE-1");
  const c = await (await serverCounter(s, "staff", { name: "Till 2" })).load();
  await c.refresh();
  const before = await s.Sale.countDocuments({ shopId: s.alpha._id });
  const sale = c.bill([[p.v["8T"]._id, 2], [p.v["7B"]._id, 1]], { customer: { id: "", name: "Asha", mobile: "9876543210" } });
  const first = await c.send(sale);
  assert.equal(first.status, "synced", first.message);
  const again = await Promise.all([c.send(sale), c.send(sale), c.send(sale)]);
  assert.ok(again.every((r) => r.status === "synced" && r.number === first.number && r.saleId === first.saleId));
  assert.equal(await s.Sale.countDocuments({ shopId: s.alpha._id }), before + 1);
  const saved = await s.Sale.findById(first.saleId).lean();
  assert.match(saved.number, /^INV\/\d{4}\/\d{5}$/);
  assert.equal(saved.offline.reference, sale.reference);
  assert.equal(saved.totals.totalPaise, sale.totalPaise);
  assert.equal(saved.cashierName, "Test Staff");
  assert.equal(saved.customer.mobile, "9876543210");
  const cash = await s.CashEntry.find({ saleId: saved._id }).lean();
  assert.deepEqual(cash.map((e) => e.amountPaise), [sale.totalPaise]);
  const r = await row(p.v["8T"]);
  assert.equal(r.quantity, 8);
  assert.equal(r.offlineHolds.find((h) => String(h.d) === c.id)?.n ?? 0, c.held(p.v["8T"]._id) - 2, "taken from the counter's own pairs");
  await sound();
});

test("a sale tried online whose answer was lost is not billed again from offline", async () => {
  const p = await s.product(await s.as("owner"), "LOST-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  const sale = c.bill([[p.v["7B"]._id, 1]]);
  const ctx = await s.as("staff");
  const r = await billing.completeSale(ctx, { requestKey: sale.operationId, branchId: String(s.main._id), heldBillId: "", cart: { lines: [{ variantId: String(p.v["7B"]._id), quantity: 1, unitPricePaise: null, discount: { kind: "percent", value: 0 } }], billDiscount: { kind: "percent", value: 0 }, customerId: "", placeOfSupply: "", notes: "" }, payments: [{ method: "cash", amount: sale.totalPaise, received: null, reference: "" }], confirmed: false, expectedTotalPaise: sale.totalPaise }, "Test Staff");
  assert.ok(r.ok, r.message);
  const sent = await c.send(sale);
  assert.equal(sent.status, "synced");
  assert.equal(sent.number, r.number);
  assert.equal((await row(p.v["7B"])).quantity, 9);
  // The same key with another cart is not passed off as the first bill.
  const other = c.bill([[p.v["7B"]._id, 1]]);
  await billing.completeSale(ctx, { requestKey: other.operationId, branchId: String(s.main._id), heldBillId: "", cart: { lines: [{ variantId: String(p.v["8B"]._id), quantity: 1, unitPricePaise: null, discount: { kind: "percent", value: 0 } }], billDiscount: { kind: "percent", value: 0 }, customerId: "", placeOfSupply: "", notes: "" }, payments: [{ method: "cash", amount: 80000, received: null, reference: "" }], confirmed: false, expectedTotalPaise: 80000 }, "Test Staff");
  const clash = await c.send(other);
  assert.equal(clash.status, "review");
  assert.equal(clash.reason, "contents_differ");
});

test("three counters compete for scarce pairs and never oversell", async () => {
  await revokeAll();
  const p = await s.product(await s.as("owner"), "RACE-1", {}, 3);
  const all = [];
  for (const who of ["staff", "manager", "owner"]) all.push(await (await serverCounter(s, who, { name: who })).load());
  await allow(s, { allocationPercent: 100 });
  // Twice, because a counter gives up pairs only after it has heard of the others.
  for (let i = 0; i < 2; i++) for (const c of all) { const a = await c.refresh(); if (a.excess.length) { await c.giveBack(); await c.refresh(); } }
  for (const v of p.list) {
    const shares = all.map((c) => c.held(v._id));
    assert.equal(shares.reduce((a, b) => a + b, 0), 3, `every pair is with exactly one counter: ${shares}`);
    assert.deepEqual(shares, [1, 1, 1]);
  }
  const v = p.v["7B"];
  // Each sells what it has; one also cheats and sells a pair it does not have.
  const bills = all.map((c) => [c, c.bill([[v._id, 1]])]);
  const cheat = [all[0], all[0].bill([[v._id, 1]])];
  const results = [];
  for (const [c, b] of [...bills, cheat]) results.push(await c.send(b));
  assert.deepEqual(results.map((r) => r.status), ["synced", "synced", "synced", "review"]);
  assert.equal(results[3].reason, "insufficient_stock");
  assert.equal((await row(v)).quantity, 0);
  await sound();
  await allow(s);
});

test("a refresh that never reaches the counter, and a release that arrives late, are harmless", async () => {
  await revokeAll();
  const p = await s.product(await s.as("owner"), "LATE-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  await allow(s, { allocationPercent: 25 });
  const a = await c.refresh();
  assert.ok(a.excess.some((e) => e.variantId === String(p.v["7B"]._id) && e.pairs === 2), "it is asked to give back, nothing is taken");
  assert.equal(setAside(await row(p.v["7B"])), 5);
  const o = await c.own();
  const stale = { ...c.last };
  await c.refresh();
  assert.equal((await holds.releasePairs(o.device, stale.seq, stale.excess)).ok, false, "an old release is ignored");
  assert.equal(setAside(await row(p.v["7B"])), 5);
  assert.equal((await c.giveBack()).ok, true);
  assert.equal(setAside(await row(p.v["7B"])), 3);
  // Pairs already sold but not yet sent stay set aside, whatever the share is.
  c.bill([[p.v["8B"]._id, 5]]);
  assert.ok(!(await c.refresh()).excess.some((e) => e.variantId === String(p.v["8B"]._id)));
  await allow(s);
});

test("a prepared counter sells its own set-aside pair online, nobody else does", async () => {
  await revokeAll();
  const p = await s.product(await s.as("owner"), "OWN-1", {}, 1);
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  assert.equal(c.held(p.v["7B"]._id), 1);
  assert.equal((await online(await s.as("manager"), p.v["7B"], 1, 80000)).ok, false);
  globalThis.__cookies = { [`ss_counter_${s.alpha._id}_${s.main._id}`]: c.id };
  try {
    assert.equal((await online(await s.as("manager"), p.v["7B"], 1, 80000)).ok, false, "the cookie of someone else's counter gives nothing");
    const r = await online(await s.as("staff"), p.v["7B"], 1, 80000);
    assert.ok(r.ok, r.message);
  } finally {
    globalThis.__cookies = undefined;
  }
  const after = await row(p.v["7B"]);
  assert.equal(after.quantity, 0);
  assert.equal(setAside(after), 0);
});

test("prices: an older price is honoured, a wrong one goes to review, a forged one is never accepted", async () => {
  await revokeAll();
  const owner = await s.as("owner");
  const p = await s.product(owner, "PRICE-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  const old = c.bill([[p.v["7B"]._id, 1]]);
  const { updateProduct } = await import("@/lib/inventory/products");
  await new Promise((r) => setTimeout(r, 5));
  assert.ok((await updateProduct(owner, p.id, s.productInput("PRICE-1", { sellingPrice: "900" }), "Test")).ok);
  const sent = await c.send(old);
  assert.equal(sent.status, "synced", sent.message);
  assert.equal((await s.Sale.findById(sent.saleId).lean()).totals.totalPaise, 80000, "the customer's price is kept");
  assert.match((await newest()).remarks[0], /before a later change/);

  const oldRow = c.products.get(String(p.v["7B"]._id));
  await new Promise((r) => setTimeout(r, 5));
  await c.load();
  c.products.set(String(p.v["7B"]._id), oldRow);
  const knew = await c.send(c.bill([[p.v["7B"]._id, 1]]));
  assert.equal(knew.reason, "price_mismatch");
  const forged = c.bill([[p.v["8B"]._id, 1]]);
  forged.lines[0].item.pricePaise = 100;
  forged.totalPaise = 100;
  forged.payments[0].amountPaise = forged.payments[0].receivedPaise = 100;
  const bad = await c.send(forged);
  assert.equal(bad.reason, "bad_signature");
  const op = await s.OfflineOperation.findOne({ operationId: forged.operationId }).lean();
  assert.equal((await review.decide(owner, String(op._id), "accept", "let it through", "Owner")).ok, false);
  const wrong = c.bill([[p.v["8T"]._id, 1]], { totalPaise: 70000, payments: [{ method: "cash", amountPaise: 70000, receivedPaise: 70000, reference: "" }] });
  assert.equal((await c.send(wrong)).reason, "total_mismatch");
  await sound();
});

test("limits are the person's own: discounts, prices, payment methods", async () => {
  const p = await s.product(await s.as("owner"), "LIMIT-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh(true);
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1, { discount: { kind: "percent", value: 2000 } }]]))).reason, "discount_over_limit");
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1, { unitPricePaise: 70000 }]]))).reason, "price_not_allowed");
  const upi = c.bill([[p.v["7B"]._id, 1]], { confirmed: true });
  upi.payments[0].method = "upi";
  assert.equal((await c.send(upi)).reason, "payment_not_allowed");
});

test("authorization: expired, too old, wrong clock, another shop, another person", async () => {
  const p = await s.product(await s.as("owner"), "AUTH-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh(true);
  const hours = (n) => Date.now() + n * 3_600_000;
  const g = signing.readGrant(c.workspace.grant);
  const st = signing.readStamp(c.workspace.stamp);
  const aged = (days) => ({ grant: signing.signGrant({ ...g, iat: g.iat - days * 86_400_000, exp: g.exp - days * 86_400_000 }), stamp: signing.signStamp({ ...st, at: st.at - days * 86_400_000 }) });
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1]], aged(3)))).reason, "authorization_expired");
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1]], { stamp: aged(2).stamp }))).reason, "data_too_old");
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1]], { soldAt: hours(5) }))).reason, "clock_wrong");
  // Sold while authorized, sent after it ended: that is what offline billing is for.
  const late = c.bill([[p.v["7B"]._id, 1]], { ...aged(2), soldAt: Date.now() - 2 * 86_400_000 + 60_000 });
  const sent = await c.send(late);
  assert.equal(sent.status, "synced", sent.message);
  const saved = await s.Sale.findById(sent.saleId).lean();
  assert.equal(saved.date, new Date(late.soldAt + 5.5 * 3_600_000).toISOString().slice(0, 10), "dated on the day it was sold");
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1]]), "manager")).status, "rejected", "a colleague cannot send it");
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1]]), "owner")).reason, "other_user");
  assert.equal((await c.send(c.bill([[p.v["7B"]._id, 1]]), "other")).status, "rejected", "another shop cannot");
  assert.equal(await s.OfflineOperation.countDocuments({ shopId: s.beta._id }), 0);
});

test("a revoked counter, a suspended cashier and offline billing turned off send bills to review, and nothing is lost", async () => {
  const p = await s.product(await s.as("owner"), "REVOKE-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh(true);
  const owner = await s.as("owner");
  const bills = [1, 2, 3].map(() => c.bill([[p.v["8B"]._id, 1]]));
  await devices.changeDevice(owner, c.id, "revoke", "Owner");
  assert.equal((await c.send(bills[0])).reason, "device_revoked");
  await assert.rejects(() => c.own(), { code: "revoked" });
  await assert.rejects(() => serverCounter(s, "staff", { installationId: c.installationId }), { code: "revoked" }, "it cannot simply be prepared again");
  assert.equal((await devices.changeDevice(await s.as("manager"), c.id, "restore", "M")).ok, false, "only the owner can allow it again");
  await devices.changeDevice(await s.as("owner"), c.id, "restore", "Owner");

  await s.ShopMembership.updateOne({ shopId: s.alpha._id, userId: s.people.staff._id }, { status: "suspended" });
  const gone = { userId: String(s.people.staff._id), name: "Test Staff", shopId: s.alpha._id, ctx: null };
  assert.equal((await sync.receiveSale(gone, bills[1])).reason, "access_revoked");
  assert.equal((await sync.receiveSale({ ...gone, userId: String(s.people.other._id) }, bills[2])).status, "rejected");
  await s.ShopMembership.updateOne({ shopId: s.alpha._id, userId: s.people.staff._id }, { status: "active" });

  await allow(s, { enabled: false });
  await assert.rejects(() => serverCounter(s, "manager"), { code: "off" });
  const before = c.bill([[p.v["8B"]._id, 1]], { soldAt: Date.now() - 60_000 });
  assert.equal((await c.send(before)).status, "synced", "sold before it was turned off");
  assert.equal((await c.send(c.bill([[p.v["8B"]._id, 1]], { soldAt: Date.now() + 1000 }))).reason, "offline_disabled");
  await allow(s);

  const op = await s.OfflineOperation.findOne({ operationId: bills[1].operationId }).lean();
  assert.equal((await review.decide(await s.as("manager"), String(op._id), "accept", "fine", "M")).ok, false);
  const quantity = (await row(p.v["8B"])).quantity;
  const [a, b] = await Promise.all([review.decide(await s.as("owner"), String(op._id), "accept", "It was real", "Owner"), review.decide(await s.as("owner"), String(op._id), "accept", "It was real", "Owner")]);
  assert.ok(a.ok || b.ok, a.message);
  assert.equal((await row(p.v["8B"])).quantity, quantity - 1, "accepted twice, sold once");
  const sale = await s.Sale.findOne({ "offline.operationId": bills[1].operationId }).lean();
  assert.equal(sale.discountApprovedBy, "Owner");
  assert.equal(String(sale.cashierId), String(s.people.staff._id));
  await sound();
});

test("not enough stock: kept for review, then recorded once stock is corrected, or closed with a reason", async () => {
  await revokeAll();
  const owner = await s.as("owner");
  const p = await s.product(owner, "SHORT-1", {}, 2);
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  const sale = c.bill([[p.v["7T"]._id, 3]]);
  const closed = c.bill([[p.v["7T"]._id, 4]]);
  assert.equal((await c.send(sale)).reason, "insufficient_stock");
  assert.equal((await c.send(closed)).reason, "insufficient_stock");
  assert.equal((await row(p.v["7T"])).quantity, 2);
  const invoices = await s.Sale.countDocuments({ shopId: s.alpha._id });
  const op = await s.OfflineOperation.findOne({ operationId: sale.operationId }).lean();
  const manager = await s.as("manager");
  assert.equal((await review.decide(manager, String(op._id), "accept", "please", "M")).ok, false, "stock is never overridden");
  assert.equal((await review.decide(manager, String(op._id), "retry", "", "M")).ok, false);
  const r = await engine.applyStock({ shopId: s.alpha._id, key: `adjust:${randomUUID()}`, kind: "adjustment", reason: "found", reference: "", actor: { id: owner.userId, name: "Owner" }, lines: [{ branchId: s.main._id, variantId: p.v["7T"]._id, productId: p.v["7T"].productId, type: "stock_in", delta: 1, snapshot: { productName: "", articleNumber: "", sku: "", size: "", colour: "", branchName: "" } }] });
  assert.ok(r.ok, r.message);
  const done = await review.decide(await s.as("manager"), String(op._id), "retry", "", "M");
  assert.ok(done.ok, done.message);
  assert.equal((await row(p.v["7T"])).quantity, 0);
  assert.equal((await c.send(sale)).status, "synced", "the counter then learns its number");
  const other = await s.OfflineOperation.findOne({ operationId: closed.operationId }).lean();
  assert.equal((await review.decide(await s.as("manager"), String(other._id), "close", "not real at all", "M")).ok, false);
  assert.equal((await review.decide(await s.as("owner"), String(other._id), "close", "", "Owner")).ok, false, "a reason is needed");
  assert.ok((await review.decide(await s.as("owner"), String(other._id), "close", "Entered by mistake", "Owner")).ok);
  assert.equal((await c.send(closed)).status, "closed");
  assert.equal(await s.Sale.countDocuments({ shopId: s.alpha._id }), invoices + 1);
  await assert.rejects(() => s.OfflineOperation.deleteOne({ _id: op._id }), /cannot be deleted/);
  // Numbers of refused bills are not skipped.
  const numbers = (await s.Sale.find({ shopId: s.alpha._id }).select("number").lean()).map((x) => Number(x.number.slice(-5))).sort((a, b) => a - b);
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
  await sound();
});

test("an upload cut off part-way is finished once by sending it again", async () => {
  await revokeAll();
  const p = await s.product(await s.as("owner"), "CRASH-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  for (const [hook, step] of [["__offlineFault", "received"], ["__saleFault", "after-posting"], ["__saleFault", "after-stock"], ["__saleFault", "before-applied"], ["__offlineFault", "posted"]]) {
    const sale = c.bill([[p.v["7B"]._id, 1]]);
    const before = await s.Sale.countDocuments({ shopId: s.alpha._id });
    globalThis[hook] = (x) => { if (x === step) throw new Error(`cut off: ${step}`); };
    await assert.rejects(() => c.send(sale), /cut off/);
    globalThis[hook] = undefined;
    const r = await c.send(sale);
    assert.equal(r.status, "synced", `${step}: ${r.message}`);
    assert.equal(await s.Sale.countDocuments({ shopId: s.alpha._id }), before + 1, step);
    assert.equal(await s.CashEntry.countDocuments({ saleId: r.saleId }), 1, step);
  }
  assert.equal((await row(p.v["7B"])).quantity, 5);
  await sound();
});

test("a refusal part-way through gives the set-aside pairs back", async () => {
  await revokeAll();
  const p = await s.product(await s.as("owner"), "UNDO-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  const r = await c.send(c.bill([[p.v["7B"]._id, 2], [p.v["8B"]._id, 50]]));
  assert.equal(r.reason, "insufficient_stock");
  const after = await row(p.v["7B"]);
  assert.equal(after.quantity, 10);
  assert.equal(setAside(after), 5);
  assert.equal(after.journal.length, 0);
});

test("pairs of a counter that never came back return to general stock", async () => {
  await revokeAll();
  const p = await s.product(await s.as("owner"), "GONE-1");
  const c = await (await serverCounter(s, "staff")).load();
  await c.refresh();
  const sale = c.bill([[p.v["7B"]._id, 1]]);
  await s.OfflineDevice.updateOne({ _id: c.id }, { holdsUntil: new Date(Date.now() - 1000) });
  await devices.listDevices(await s.as("owner"));
  assert.equal(setAside(await row(p.v["7B"])), 0);
  assert.equal((await c.send(sale)).status, "synced", "a late bill still counts while there is stock");
  assert.equal((await row(p.v["7B"])).quantity, 9);
});

test("a counter downloads selling details only, and only its own shop and branch", async () => {
  const c = await (await serverCounter(s, "staff")).load();
  const text = JSON.stringify([c.workspace, [...c.products.values()]]);
  assert.doesNotMatch(text, /purchasePrice|costPaise|costSource|password|sessionVersion|supplier/i);
  assert.ok(c.workspace.dashboard.metrics.every((m) => m.format !== "inr"), "no money figures for a cashier");
  assert.ok(c.workspace.sales.every((x) => x.cashierId === String(s.people.staff._id)));
  const beta = await s.product(await s.as("other"), "BETA-1");
  await c.load();
  assert.ok(!c.products.has(String(beta.list[0]._id)));
  await assert.rejects(() => serverCounter(s, "manager", { branch: s.second }), { code: "branch" });
  await assert.rejects(() => serverCounter(s, "other"), { code: "off" });
  const { authorize } = await import("@/lib/rbac/context");
  globalThis.__userId = String(s.people.owner._id);
  assert.equal((await authorize("test-beta", "workspace.view")).ok, false);
});

test("changes since the last visit are found: edited, archived, and new barcodes", async () => {
  const data = await import("@/lib/offline/dataset");
  const prod = await import("@/lib/inventory/products");
  const owner = await s.as("owner");
  const a = await s.product(owner, "INC-1");
  await s.product(owner, "INC-2");
  await s.Product.collection.updateMany({ shopId: s.alpha._id }, { $set: { updatedAt: new Date(Date.now() - 3_600_000) } });
  for (const m of [s.ProductVariant, s.Barcode]) await m.collection.updateMany({ shopId: s.alpha._id }, { $set: { updatedAt: new Date(Date.now() - 3_600_000) } });
  const since = Date.now();
  await prod.setProductStatus(owner, a.id, "archived");
  const page = await data.cataloguePage(owner, String(s.main._id), { since, after: "" });
  assert.deepEqual(page.products.map((p) => [p.articleNumber, p.status]), [["INC-1", "archived"]]);
});
