import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { allow } from "../support/counter.mjs";
import { openShop } from "../support/shop.mjs";

/**
 * The browser's code against the real server code, with a simulated IndexedDB
 * and a simulated network between them. The real browser is tested in
 * tests/browser.
 */
let s, route, db, down, sell, sync, cat, access, view, receipt;
const net = { up: true, /** Loses the answer after the server did the work. */ lose: null, calls: [] };
const PIN = "482915";
const NO = { kind: "percent", value: 0 };

before(async () => {
  Object.defineProperty(globalThis, "navigator", { value: { onLine: true, storage: { persist: async () => true } }, configurable: true });
  globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  globalThis.localStorage = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } };
  s = await openShop("offline_counter");
  route = await import("@/app/api/w/[slug]/offline/[action]/route");
  [db, down, sell, sync, cat, access, view, receipt] = await Promise.all(["db", "download", "sell", "sync", "catalogue", "access", "view", "receipt"].map((m) => import(`@/lib/offline/client/${m}`)));
  globalThis.fetch = async (url, init) => {
    if (!net.up) throw new TypeError("fetch failed");
    if (url === "/api/health") return Response.json({ ok: true, now: Date.now() });
    const [, slug, action] = /^\/api\/w\/([^/]+)\/offline\/(\w+)$/.exec(url);
    net.calls.push(action);
    const res = await route.POST(new Request(`http://x${url}`, { ...init, signal: undefined }), { params: Promise.resolve({ slug, action }) });
    if (net.lose?.(action)) throw new TypeError("answer lost");
    return res;
  };
  await allow(s);
  await s.ShopMembership.updateOne({ shopId: s.alpha._id, userId: s.people.staff._id }, { extraPermissions: ["offline.use"] });
});
after(() => s?.close());

const scopeOf = (who, branch = s.main) => ({ shopId: String(s.alpha._id), userId: String(s.people[who]._id), branchId: String(branch._id), slug: "test-alpha" });
const be = (who) => (globalThis.__userId = String(s.people[who]._id));
async function counter(who = "staff") {
  be(who);
  const d = db.counterDb(scopeOf(who));
  await access.setPin(d, PIN);
  const stages = [];
  const r = await down.prepare(d, "Front desk", (x) => stages.push(x));
  assert.ok(r.ok, r.message);
  assert.equal(stages.at(-1), "ready");
  return d;
}
async function bill(d, lines, more = {}) {
  const cart = { lines: lines.map(([v, quantity]) => ({ variantId: String(v._id), quantity, unitPricePaise: null, discount: NO })), billDiscount: NO, customer: null, placeOfSupply: "", notes: "", heldId: "", approved: "", ...more.cart };
  const total = more.total ?? lines.reduce((n, [, q]) => n + q * 80000, 0);
  return sell.sellOffline(d, { requestKey: more.key ?? randomUUID(), cart, payments: more.payments ?? [{ method: "cash", amount: String(total / 100), received: "", reference: "" }], confirmed: false, expectedTotalPaise: total });
}
const qty = async (v) => (await s.Inventory.findOne({ branchId: s.main._id, variantId: v._id }).lean()).quantity;
const statuses = async (d) => (await d.sales.orderBy("sequence").toArray()).map((x) => x.status);

test("preparing downloads everything, and searching and scanning work without the server", async () => {
  const p = await s.product(await s.as("owner"), "LOCAL-1");
  await s.product(await s.as("owner"), "LOCAL-2", { status: "inactive" }).catch(() => undefined);
  const d = await counter();
  net.up = false;
  const home = await cat.localCatalogue(d, {});
  assert.ok(home.products.some((x) => x.id === p.id));
  for (const q of ["local-1", "tan 8", p.v["7B"].sku, p.v["7B"].internalBarcode]) {
    const r = await cat.localCatalogue(d, { q });
    assert.ok(r.products.some((x) => x.id === p.id), q);
  }
  assert.equal((await cat.localCatalogue(d, { q: p.v["7B"].internalBarcode })).exact, String(p.v["7B"]._id));
  assert.equal((await cat.localCatalogue(d, { q: "nothing like this" })).products.length, 0);
  const scan = (value) => cat.localScan(d, { eventId: randomUUID(), value, format: null, workflow: "billing" });
  const hit = await scan(p.v["8T"].internalBarcode);
  assert.equal(hit.status, "ok");
  assert.equal(hit.item.variantId, String(p.v["8T"]._id));
  assert.equal(hit.item.stock, 5, "what this counter may sell offline, not what the branch has");
  assert.equal((await scan(`SSP1-${String(p.v["8T"]._id).toUpperCase()}`)).item.variantId, String(p.v["8T"]._id));
  assert.equal((await scan("0000999")).status, "unknown");
  assert.equal((await scan("https://x.test/r/abc")).status, "invalid");
  net.up = true;
});

test("a scan offline means what it means online, for every kind of code", async () => {
  const { resolveScan } = await import("@/lib/scanning/resolve");
  const ctx = await s.as("staff");
  const d = db.counterDb(scopeOf("staff"));
  const variants = await s.ProductVariant.find({ shopId: s.alpha._id }).lean();
  for (const v of variants) for (const value of [v.sku, v.internalBarcode, `SSP1-${v._id}`]) {
    const event = { eventId: "e".repeat(20), value, format: null, workflow: "billing", branchId: String(s.main._id) };
    const [here, there] = [await cat.localScan(d, event), await resolveScan(ctx, event)];
    const cut = (r) => [r.status, r.message, r.matchedBy, r.item?.variantId, r.item?.pricePaise];
    assert.deepEqual(cut(here), cut(there), value);
  }
});

test("critical scenario: 10 pairs, three offline sales of 4 pairs, a restart, one synchronization, no duplicates", async () => {
  const p = await s.product(await s.as("owner"), "CRITICAL-1");
  const v = p.v["7B"];
  let d = await counter();
  const [sales, payments] = [await s.Sale.countDocuments({ shopId: s.alpha._id }), await s.CashEntry.countDocuments({ shopId: s.alpha._id })];
  net.up = false;
  const made = [await bill(d, [[v, 2]]), await bill(d, [[v, 1]]), await bill(d, [[v, 1]])];
  assert.ok(made.every((r) => r.ok), JSON.stringify(made));
  assert.equal(await qty(v), 10, "the server knows nothing yet");
  assert.equal((await cat.available(d, [String(v._id)])).get(String(v._id)), 1);
  assert.equal((await bill(d, [[v, 2]])).ok, false, "only one set-aside pair is left");
  // Closing the app and opening it again.
  d.close();
  await d.open();
  assert.deepEqual((await statuses(d)).slice(-3), ["pending", "pending", "pending"]);
  net.up = true;
  // The first upload is recorded, but its answer never arrives.
  net.lose = (a) => a === "sync";
  assert.equal((await sync.syncNow(d, { force: true })).ok, false);
  assert.deepEqual((await statuses(d)).slice(-3), ["retry", "retry", "retry"]);
  net.lose = null;
  for (let i = 0; i < 3; i++) assert.ok((await sync.syncNow(d, { force: true })).ok);
  assert.deepEqual((await statuses(d)).slice(-3), ["synced", "synced", "synced"]);
  assert.equal(await s.Sale.countDocuments({ shopId: s.alpha._id }), sales + 3);
  assert.equal(await s.CashEntry.countDocuments({ shopId: s.alpha._id }), payments + 3);
  assert.equal(await qty(v), 6);
  const saved = await s.Sale.find({ "offline.operationId": { $in: made.map((m) => m.sale.operationId) } }).sort({ number: 1 }).lean();
  assert.deepEqual(saved.map((x) => x.offline.reference), made.map((m) => m.sale.reference), "official numbers follow the order of the sales");
  assert.equal(new Set(saved.map((x) => x.number)).size, 3);
  assert.equal(saved.reduce((n, x) => n + x.totals.totalPaise, 0), 4 * 80000);
  const me = (await d.read("counter")).id;
  const held = (await d.stock.get(String(v._id))).held;
  const row = await s.Inventory.findOne({ branchId: s.main._id, variantId: v._id }).lean();
  assert.equal(held, row.offlineHolds.find((h) => String(h.d) === me)?.n, "both sides agree on the set-aside pairs");
});

test("saving the same sale twice, even at the same moment, makes one bill", async () => {
  const p = await s.product(await s.as("owner"), "TWICE-1");
  const d = await counter();
  const key = randomUUID();
  const r = await Promise.all([1, 2, 3].map(() => bill(d, [[p.v["7B"], 1]], { key })));
  assert.ok(r.every((x) => x.ok && x.sale.reference === r[0].sale.reference));
  assert.equal(await d.sales.where("operationId").equals(key).count(), 1);
  const many = await Promise.all(Array.from({ length: 8 }, () => bill(d, [[p.v["8B"], 1]])));
  assert.equal(many.filter((x) => x.ok).length, 5, "only the five set-aside pairs, however fast");
  assert.equal(new Set(many.filter((x) => x.ok).map((x) => x.sale.sequence)).size, 5);
  await sync.syncNow(d, { force: true });
  assert.equal(await qty(p.v["8B"]), 5);
});

test("limits hold on the counter: payment method, price, discount, total, number of waiting bills, authorization, clock", async () => {
  const p = await s.product(await s.as("owner"), "RULES-1");
  const d = await counter();
  const v = p.v["7B"];
  const no = async (r, text) => assert.match((await r).message ?? "accepted", text);
  await no(bill(d, [[v, 1]], { payments: [{ method: "upi", amount: "800", received: "", reference: "" }] }), /cannot be used offline/);
  await no(bill(d, [[v, 1]], { payments: [{ method: "cash", amount: "700", received: "", reference: "" }] }), /does not match/);
  await no(bill(d, [[v, 1]], { total: 70000 }), /now comes to/);
  await no(bill(d, [], { total: 72000, cart: { lines: [{ variantId: String(v._id), quantity: 1, unitPricePaise: null, discount: { kind: "percent", value: 1000 } }] } }), /more than you can give/);
  await no(bill(d, [], { total: 70000, cart: { lines: [{ variantId: String(v._id), quantity: 1, unitPricePaise: 70000, discount: NO }] } }), /cannot change prices/);
  const rules = await d.read("rules");
  await d.write("rules", { ...rules, grantToken: rules.grantToken.replace(/^./, (c) => (c === "e" ? "f" : "e")) });
  await no(bill(d, [[v, 1]]), /not valid/);
  await d.write("rules", rules);
  const real = Date.now;
  try {
    Date.now = () => real() + 25 * 3_600_000;
    await no(bill(d, [[v, 1]]), /expired/);
    Date.now = () => real() - 3 * 3_600_000;
    await no(bill(d, [[v, 1]]), /clock was set back/);
  } finally {
    Date.now = real;
  }
  assert.ok((await bill(d, [[v, 1]])).ok);
  await sync.syncNow(d, { force: true });
});

test("the PIN: a wrong one is counted and then has to wait", async () => {
  const d = await counter();
  assert.ok(access.pinProblem("1234") && access.pinProblem("111111") && access.pinProblem("123456") && !access.pinProblem(PIN));
  assert.ok((await access.tryPin(d, PIN)).ok);
  assert.ok(!JSON.stringify(await d.read("pin")).includes(PIN));
  for (let i = 0; i < 5; i++) assert.equal((await access.tryPin(d, "000001")).ok, false);
  assert.match((await access.tryPin(d, PIN)).message, /Too many/);
  await access.setPin(d, PIN);
});

test("a conflict keeps its pairs back, and the counter learns what was decided", async () => {
  const review = await import("@/lib/offline/review");
  const p = await s.product(await s.as("owner"), "DECIDE-1");
  const d = await counter();
  net.up = false;
  const [a, b] = [await bill(d, [[p.v["7B"], 2]]), await bill(d, [[p.v["8B"], 1]])];
  net.up = true;
  // Meanwhile the pairs were given to general stock and sold, as after a long absence.
  await s.Inventory.updateMany({ branchId: s.main._id, productId: p.v["7B"].productId }, { $set: { offlineHolds: [], quantity: 0 } });
  be("staff");
  await sync.syncNow(d, { force: true });
  assert.deepEqual((await statuses(d)).slice(-2), ["review", "review"]);
  const v = await view.counterView(d);
  assert.ok(v.attention >= 2 && v.unsent === 0);
  assert.equal(view.statusText(await d.sales.get(a.sale.operationId)).label, "Conflict");
  await assert.rejects(async () => { await d.sales.update(a.sale.operationId, { status: "rejected" }); await db.deleteCounter(d.scope); }, /unsent/, "a bill that is only here blocks clearing");
  await d.sales.update(a.sale.operationId, { status: "review" });
  await s.Inventory.updateOne({ branchId: s.main._id, variantId: p.v["7B"]._id }, { quantity: 2 });
  const op = async (x) => String((await s.OfflineOperation.findOne({ operationId: x.sale.operationId }).lean())._id);
  const [one, two] = [await op(a), await op(b)];
  const owner = await s.as("owner");
  assert.ok((await review.decide(owner, one, "retry", "", "Owner")).ok);
  assert.ok((await review.decide(owner, two, "close", "Goods came back", "Owner")).ok);
  be("staff");
  await sync.syncNow(d, { force: true });
  assert.deepEqual((await statuses(d)).slice(-2), ["synced", "closed"]);
});

test("someone else's session never sends these bills; the owner can hand them in for review", async () => {
  const p = await s.product(await s.as("owner"), "SESSION-1");
  const d = await counter("staff");
  net.up = false;
  await bill(d, [[p.v["7B"], 1]]);
  net.up = true;
  be("manager");
  const r = await sync.syncNow(d, { force: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /Someone else/);
  assert.equal((await statuses(d)).at(-1), "auth");
  assert.equal(await d.read("block"), null, "another person's session says nothing about this counter");
  be("owner");
  assert.ok((await sync.syncNow(d, { force: true, onBehalf: true })).ok);
  assert.equal((await statuses(d)).at(-1), "review");
  assert.equal((await d.sales.orderBy("sequence").last()).error.code, "other_user");
  be("staff");
});

test("revoking stops the counter the next time it is online", async () => {
  const devices = await import("@/lib/offline/devices");
  const p = await s.product(await s.as("owner"), "STOP-1");
  const d = await counter();
  const id = (await d.read("counter")).id;
  await devices.changeDevice(await s.as("owner"), id, "revoke", "Owner");
  assert.ok((await bill(d, [[p.v["7B"], 1]])).ok, "without internet it cannot know");
  be("staff");
  assert.equal((await sync.syncNow(d, { force: true })).ok, false);
  assert.equal((await statuses(d)).at(-1), "review");
  assert.match((await bill(d, [[p.v["7B"], 1]])).message, /revoked/);
  assert.equal((await view.counterView(d)).state, "blocked");
  await devices.changeDevice(await s.as("owner"), id, "restore", "Owner");
  be("staff");
  assert.ok((await sync.syncNow(d, { force: true })).ok);
  assert.equal((await view.counterView(d)).state, "ready");
});

test("an interrupted download goes on where it stopped, and later changes arrive alone", async () => {
  const owner = await s.as("owner");
  const p = await s.product(owner, "PAGES-1");
  be("staff");
  const d = await counter();
  await d.meta.delete("catalogue");
  net.lose = (a) => a === "catalogue";
  assert.equal((await down.refreshWorkspace(d)).ok, false);
  assert.ok(await d.read("progress"));
  net.lose = null;
  net.calls = [];
  assert.ok((await down.refreshWorkspace(d)).ok);
  assert.deepEqual(net.calls, ["catalogue"], "the settings are not asked for again");
  const { setProductStatus } = await import("@/lib/inventory/products");
  await setProductStatus(owner, p.id, "archived");
  be("staff");
  assert.ok((await sync.syncNow(d, { force: true })).ok);
  assert.equal((await d.products.get(p.id)).status, "archived");
  assert.equal((await cat.localScan(d, { eventId: "x".repeat(20), value: p.v["7B"].sku, format: null, workflow: "billing" })).status, "archived");
  assert.match((await bill(d, [[p.v["7B"], 1]])).message, /no longer for sale/);
});

test("a sale tried online keeps its pairs reserved until its fate is known", async () => {
  const p = await s.product(await s.as("owner"), "TRY-1");
  const d = await counter();
  const id = String(p.v["7B"]._id);
  await d.online.put({ requestKey: "k1", at: Date.now(), doneAt: null, lines: [{ variantId: id, quantity: 3 }] });
  assert.equal((await cat.available(d, [id])).get(id), 2);
  assert.equal((await cat.available(d, [id], "k1")).get(id), 5, "for that sale itself they are free");
  await d.online.update("k1", { doneAt: Date.now() - 1 });
  await down.refreshStock(d);
  assert.equal((await cat.available(d, [id])).get(id), 5);
});

test("the provisional receipt says what it is, and carries no signature or QR code", async () => {
  const p = await s.product(await s.as("owner"), "PAPER-1");
  const d = await counter();
  const r = await bill(d, [[p.v["7B"], 1]]);
  const { renderReceipt } = await import("@/lib/receipts/html");
  for (const lang of ["en", "ta"]) {
    const doc = receipt.provisionalDoc(r.sale, await d.read("rules"), lang);
    assert.equal(doc.number, r.sale.reference);
    assert.equal(doc.signature, false);
    assert.equal(doc.qr, null);
    for (const f of ["58mm", "80mm", "a4"]) {
      const html = renderReceipt(doc, f);
      assert.match(html, lang === "en" ? /Not a tax invoice/ : /வரி விலைப்பட்டியல் அல்ல/);
      assert.ok(html.includes(r.sale.reference) && !html.includes("INV/"));
    }
  }
  await sync.syncNow(d, { force: true });
});

test("clearing the device is possible once everything is sent, and leaves nothing", async () => {
  const d = await counter();
  assert.equal((await view.counterView(d)).unsent, 0);
  await db.deleteCounter(d.scope);
  assert.equal(await db.counterIndex().counters.get(db.scopeKey(d.scope)), undefined);
  assert.ok(!(await indexedDB.databases()).some((x) => x.name === d.name));
});
