import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { openApp, prepareCounter, sell, unlock, until } from "../support/browser.mjs";
import { allow } from "../support/counter.mjs";

/** The real app in a real Chrome, with the connection really cut. */
let app, s, p;
const W = "/w/test-alpha";
before(async () => {
  app = await openApp("browser_offline");
  s = app.s;
  await allow(s);
  await s.ShopMembership.updateOne({ shopId: s.alpha._id, userId: s.people.staff._id }, { extraPermissions: ["offline.use"] });
  p = await s.product(await s.as("owner"), "BR-1");
});
after(() => app?.close());

const qty = async (v) => (await s.Inventory.findOne({ branchId: s.main._id, variantId: v._id }).lean()).quantity;
const cut = async (d, on) => { app.net(!on); await d.setOffline(on); };
const waitingText = (page, n) => page.getByText("Bills waiting", { exact: true }).locator("xpath=following-sibling::dd").filter({ hasText: new RegExp(`^${n}$`) }).waitFor();

let staff;
test("critical: 10 pairs, three offline sales of 4 pairs, two browser restarts, one synchronization, nothing twice", async () => {
  staff = await app.device("staff");
  await prepareCounter(staff, "test-alpha");
  await staff.go(`${W}/billing`);
  await staff.page.getByRole("button", { name: /^Add Shoe BR-1, Black, size 7\. 10 left/ }).waitFor();
  assert.equal(await qty(p.v["7B"]), 10);

  await cut(staff, true);
  await staff.page.getByText("You are offline. Cash billing is available.").waitFor();
  const refs = [await sell(staff.page, "Shoe BR-1, Black, size 7", 2)];
  assert.match(refs[0], /^OFF-MAIN-/);

  // Closed and opened again without a connection: the page it was on leads to the offline counter.
  await staff.stop();
  await staff.start(`${W}/billing`);
  assert.match(staff.page.url(), /\/offline\?from=/);
  await unlock(staff.page, "111222");
  await staff.page.getByText(/Wrong PIN/).waitFor();
  await unlock(staff.page);
  refs.push(await sell(staff.page, "Shoe BR-1, Black, size 7"), await sell(staff.page, "Shoe BR-1, Black, size 7"));
  assert.equal(new Set(refs).size, 3);

  await staff.stop();
  await staff.start("/offline");
  await unlock(staff.page);
  await staff.page.getByRole("button", { name: "Overview" }).click();
  await waitingText(staff.page, 3);
  assert.equal(await s.Sale.countDocuments({ branchId: s.main._id }), 0, "nothing reached the server");

  // Back online: sent by itself, without a tap.
  await cut(staff, false);
  await until(async () => (await s.Sale.countDocuments({ branchId: s.main._id })) === 3, "three sales on the server");
  await waitingText(staff.page, 0);
  const sales = await s.Sale.find({ branchId: s.main._id }).lean();
  assert.deepEqual(sales.map((x) => x.offline.reference).sort(), [...refs].sort());
  assert.equal(new Set(sales.map((x) => x.number)).size, 3);
  assert.equal(sales.reduce((n, x) => n + x.totals.totalPaise, 0), 4 * 80000);
  assert.equal(sales.flatMap((x) => x.payments).length, 3);
  assert.equal(await qty(p.v["7B"]), 6);

  // Asked again, by hand and in two tabs at once.
  await staff.go(`${W}/offline`);
  const tab = await staff.ctx.newPage();
  await tab.goto(`${app.base}${W}/offline`);
  for (const page of [staff.page, tab]) await page.getByRole("button", { name: "Sync now" }).first().click();
  for (const page of [staff.page, tab]) await page.getByText("Everything is up to date.").waitFor();
  await tab.close();
  assert.equal(await s.Sale.countDocuments({ branchId: s.main._id }), 3);
  assert.equal(await qty(p.v["7B"]), 6);
  const sold = await s.StockMovement.find({ branchId: s.main._id, variantId: p.v["7B"]._id, type: "sale" }).lean();
  assert.equal(sold.reduce((n, m) => n + Math.abs(m.quantityChange), 0), 4);
  // The owner's reports, read the way the pages read them.
  const { buildReport } = await import("@/lib/reports/build");
  const report = async (name, key) => (await buildReport(await s.as("owner"), name, { period: "today" }, "export")).report.metrics.find((m) => m.key === key)?.value;
  assert.equal(await report("sales", "net"), 4 * 80000);
  assert.equal(await report("sales", "bills"), 3);
  const { report: paid } = await buildReport(await s.as("owner"), "payments", { period: "today", view: "branch" }, "export");
  assert.equal(paid.tables.find((t) => t.id === "detail").rows.reduce((n, r) => n + r.cells.net, 0), 4 * 80000);
  assert.deepEqual(staff.errors, []);
});

test("billing online is as before, on a counter and in a browser that is none", async () => {
  await staff.go(`${W}/billing`);
  assert.match(await sell(staff.page, "Shoe BR-1, Tan, size 7"), /^INV\/\d{4}\/00004$/);
  const manager = await app.device("manager");
  await manager.go(`${W}/billing`);
  assert.match(await sell(manager.page, "Shoe BR-1, Tan, size 7"), /^INV\/\d{4}\/00005$/);
  assert.equal(await qty(p.v["7T"]), 8);
  const rows = await manager.page.evaluate(async () => {
    let n = 0;
    for (const { name } of (await indexedDB.databases()).filter((d) => d.name.startsWith("solesync-offline:"))) {
      const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
      for (const t of db.objectStoreNames) n += await new Promise((ok) => { const r = db.transaction(t).objectStore(t).count(); r.onsuccess = () => ok(r.result); });
      db.close();
    }
    return n;
  });
  assert.equal(rows, 0, "a browser that was not prepared keeps nothing of the shop");
  assert.deepEqual([...staff.errors, ...manager.errors], []);
  await manager.stop();
});

test("the service worker keeps no private page, data or answer", async () => {
  const kept = await staff.page.evaluate(async () => {
    const out = [];
    for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(new URL(r.url).pathname);
    return out;
  });
  assert.ok(kept.includes("/offline"));
  assert.deepEqual(kept.filter((u) => u.startsWith("/w/") || u.startsWith("/api/") || u.startsWith("/login")), []);
  assert.deepEqual(kept.filter((u) => /ort-wasm|\.onnx/.test(u)), [], "a counter does not carry the engine of picture search");
});
