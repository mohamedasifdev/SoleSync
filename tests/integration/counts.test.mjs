import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { key, openShop } from "../support/shop.mjs";

let s, k, stock;
before(async () => {
  s = await openShop("counts");
  k = await import("@/lib/counts/counts");
  stock = await import("@/lib/inventory/stock");
});
after(() => s?.close());

const qty = async (v, branch = s.main) => (await s.Inventory.findOne({ branchId: branch._id, variantId: v._id }).lean())?.quantity ?? 0;
const start = async (ctx, extra = {}) => {
  const r = await k.createCount(ctx, { requestKey: key(), branchId: String(s.main._id), scope: "all", scopeId: "", note: "", ...extra }, "Test");
  assert.ok(r.ok, r.message);
  return r.id;
};
const add = (v, eventId = key()) => ({ how: "add", eventId, variantId: String(v._id), quantity: 1 });
const set = (v, quantity) => ({ how: "set", variantId: String(v._id), quantity });
const adjust = (ctx, v, type, quantity) => stock.adjustScanned(ctx, { requestKey: key(), branchId: String(s.main._id), type, reason: "Test change", reference: "", lines: [{ variantId: String(v._id), quantity }] }, "Test");

test("count, submit, approve: stock changes once, and only on approval", async () => {
  const owner = await s.as("owner");
  const p = await s.product(owner, "CT-1");
  const manager = await s.as("manager");
  const id = await start(manager);
  const event = key();
  await k.recordEntries(manager, id, [add(p.v["7B"], event)], "M");
  await k.recordEntries(manager, id, [add(p.v["7B"], event)], "M");
  let d = await k.countDetail(manager, id);
  assert.equal(d.lines.find((l) => l.variantId === String(p.v["7B"]._id)).counted, 1, "a repeated event counts once");
  await Promise.all(Array.from({ length: 6 }, () => k.recordEntries(manager, id, [add(p.v["7B"])], "M")));
  await k.recordEntries(manager, id, [set(p.v["8B"], 12), set(p.v["7T"], 10)], "M");
  d = await k.countDetail(manager, id);
  assert.equal(d.lines.find((l) => l.variantId === String(p.v["7B"]._id)).counted, 7);
  assert.equal(d.uncounted.sizes, 1);
  assert.equal(await qty(p.v["7B"]), 10);
  assert.ok((await k.submitCount(manager, { id, uncounted: "skip", note: "" }, "M")).ok);
  assert.equal(await qty(p.v["7B"]), 10, "submitting changes nothing");
  assert.equal((await k.approveCount(manager, id, "Checked", "M")).ok, false, "a manager needs the owner's permission to approve");
  const again = await s.as("owner");
  const r = await Promise.all([k.approveCount(again, id, "Checked twice", "O"), k.approveCount(again, id, "Checked twice", "O"), k.approveCount(again, id, "Checked twice", "O")]);
  assert.equal(r.filter((x) => x.ok).length, 1);
  assert.deepEqual([await qty(p.v["7B"]), await qty(p.v["8B"]), await qty(p.v["7T"]), await qty(p.v["8T"])], [7, 12, 10, 10]);
  assert.equal(await s.StockMovement.countDocuments({ variantId: p.v["7B"]._id, type: "correction" }), 1);
  assert.equal((await k.approveCount(again, id, "Again", "O")).ok, false);
  assert.equal((await k.recordEntries(again, id, [set(p.v["7B"], 1)], "O")).ok, false);
});

test("stock that moves after counting must be counted again", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "ST-1");
  const id = await start(ctx);
  await k.recordEntries(ctx, id, [set(p.v["7B"], 9)], "O");
  assert.ok((await adjust(ctx, p.v["7B"], "stock_out", 1)).ok);
  assert.equal((await k.submitCount(ctx, { id, uncounted: "skip", note: "" }, "O")).ok, false);
  const r = await k.recheckEntry(ctx, id, String(p.v["7B"]._id), 9, "O");
  assert.equal(r.lines[0].difference, 0);
  assert.ok((await k.submitCount(ctx, { id, uncounted: "skip", note: "" }, "O")).ok);
  // Sold and put back: the same figure, but not the same stock.
  await adjust(ctx, p.v["7B"], "stock_in", 1);
  await adjust(ctx, p.v["7B"], "stock_out", 1);
  assert.equal((await k.approveCount(ctx, id, "Checked", "O")).ok, false);
  assert.ok((await k.sendBack(ctx, id, "Stock moved", "O")).ok);
  await k.recheckEntry(ctx, id, String(p.v["7B"]._id), 8, "O");
  assert.ok((await k.submitCount(ctx, { id, uncounted: "skip", note: "" }, "O")).ok);
  assert.ok((await k.approveCount(ctx, id, "Checked", "O")).ok);
  assert.equal(await qty(p.v["7B"]), 8);
});

test("not found means zero only when that is chosen; cancelling changes nothing", async () => {
  const ctx = await s.as("owner");
  const { Brand } = await import("@/models/Brand");
  const brand = await Brand.create({ shopId: s.alpha._id, name: "Counted", nameKey: "counted" }).catch(async () => (await import("@/lib/inventory/catalog")).createBrand(ctx, "Counted"));
  const brandId = String(brand._id ?? brand.id);
  const p = await s.product(ctx, "ZR-1", { brandId });
  const q = await s.product(ctx, "ZR-2");
  const id = await start(ctx, { scope: "brand", scopeId: brandId });
  assert.equal((await k.recordEntries(ctx, id, [set(q.v["7B"], 1)], "O")).ok, false, "outside the scope");
  await k.recordEntries(ctx, id, [set(p.v["7B"], 10)], "O");
  assert.ok((await k.submitCount(ctx, { id, uncounted: "zero", note: "" }, "O")).ok);
  assert.ok((await k.approveCount(ctx, id, "Empty shelf", "O")).ok);
  assert.deepEqual([await qty(p.v["7B"]), await qty(p.v["8B"]), await qty(q.v["7B"])], [10, 0, 10]);
  const other = await start(ctx);
  await k.recordEntries(ctx, other, [set(q.v["7B"], 0)], "O");
  assert.ok((await k.cancelCount(ctx, other, "Started by mistake", "O")).ok);
  assert.equal((await k.submitCount(ctx, { id: other, uncounted: "skip", note: "" }, "O")).ok, false);
  assert.equal(await qty(q.v["7B"]), 10);
});

test("branches, shops and permissions", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "PM-1");
  const far = await start(ctx, { branchId: String(s.second._id) });
  const manager = await s.as("manager");
  assert.equal(await k.countDetail(manager, far), null);
  assert.equal((await k.recordEntries(manager, far, [set(p.v["7B"], 1)], "M")).ok, false);
  assert.equal((await k.createCount(manager, { requestKey: key(), branchId: String(s.second._id), scope: "all", scopeId: "", note: "" }, "M")).ok, false);
  const other = await s.as("other");
  assert.equal(await k.countDetail(other, far), null);
  assert.equal((await k.cancelCount(other, far, "Not mine", "X")).ok, false);
  const staff = await s.as("staff");
  for (const x of ["counts.manage", "counts.approve", "barcodes.manage", "labels.print", "inventory.manage", "inventory.costs"]) assert.equal(staff.permissions.has(x), false, x);
  // Given by the owner, and only what may be given.
  const { updateMember } = await import("@/lib/rbac/team");
  const owner = await s.as("owner");
  const m = await s.ShopMembership.findOne({ shopId: s.alpha._id, userId: s.people.staff._id }).lean();
  assert.ok((await updateMember(owner, { memberId: String(m._id), role: "staff", branchIds: [String(s.main._id)], extraPermissions: ["labels.print", "counts.approve", "inventory.costs"] })).ok);
  const now = await s.as("staff");
  assert.deepEqual([now.permissions.has("labels.print"), now.permissions.has("counts.approve"), now.permissions.has("inventory.costs")], [true, false, false]);
});

test("scanned stock changes: the engine's rules, once per request", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "AD-1");
  const one = { requestKey: key(), branchId: String(s.main._id), type: "damaged", reason: "Water damage", reference: "", lines: [{ variantId: String(p.v["7B"]._id), quantity: 2 }] };
  const r = await Promise.all([stock.adjustScanned(ctx, one, "O"), stock.adjustScanned(ctx, one, "O")]);
  assert.ok(r.some((x) => x.ok));
  assert.equal(await qty(p.v["7B"]), 8);
  assert.equal((await adjust(ctx, p.v["7B"], "stock_out", 9)).ok, false);
  assert.equal(await qty(p.v["7B"]), 8);
  const manager = await s.as("manager");
  assert.equal((await stock.adjustScanned(manager, { ...one, requestKey: key(), branchId: String(s.second._id) }, "M")).ok, false);
  const other = await s.as("other");
  assert.equal((await stock.adjustScanned(other, { ...one, requestKey: key(), branchId: String(s.betaMain._id) }, "X")).ok, false);
});
