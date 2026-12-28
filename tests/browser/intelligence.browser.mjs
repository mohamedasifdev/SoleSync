/** Retail Intelligence in a real Chrome, against the production build. The shop and its bills are MADE UP (tests/support/retail.mjs). */
import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { openApp, until } from "../support/browser.mjs";
import { openRetail } from "../support/retail.mjs";

let app, s, owner, models;
const W = "/w/test-alpha";
const I = `${W}/intelligence`;
const PAGES = ["", "/demand", "/restock", "/sizes", "/slow-stock", "/returns", "/branches", "/alerts", "/accuracy"];
const shot = (d, name) => (process.env.SHOTS ? d.page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }) : null);
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

before(async () => {
  app = await openApp("browser_intel", {}, openRetail);
  s = app.s;
  models = await import("@/models/Intelligence");
  const { Supplier } = await import("@/models/Supplier");
  await Supplier.collection.insertOne({ shopId: s.alpha._id, name: "Test Supplier", nameKey: "test supplier", code: "S1", status: "active", createdAt: new Date(), updatedAt: new Date() });
  owner = await app.device("owner");
});
after(() => app?.close());

test("the first visit calculates by itself and shows the figures with their range", async () => {
  await owner.go(I);
  await owner.page.getByRole("heading", { name: "Order first" }).waitFor({ timeout: 30_000 });
  assert.equal(await models.IntelRun.countDocuments({ shopId: s.alpha._id, status: "done" }), 1);
  const text = await owner.page.locator("main").innerText();
  assert.match(text, /Likely to sell in 30 days\s+\d+ pairs\s+Likely \d+ to \d+/);
  assert.match(text, /₹/, "the owner sees costs");
  await shot(owner, "intel-overview");
});

test("every page opens, on a computer and a phone, without errors", async () => {
  const { page } = owner;
  for (const size of [{ width: 1280, height: 850 }, { width: 820, height: 1100 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    for (const p of PAGES) {
      await owner.go(I + p);
      await page.locator("h1").first().waitFor();
      await page.getByRole("navigation").first().waitFor({ state: "attached" });
      assert.ok((await wide(page)) <= 0, `${p} is too wide at ${size.width}`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 850 });
  assert.deepEqual(owner.errors, []);
});

test("filters narrow the forecast and stay in the address", async () => {
  const { page } = owner;
  await owner.go(`${I}/demand?q=RISE1`);
  await page.getByRole("link", { name: "Rise Trainer" }).first().waitFor();
  assert.equal(await page.getByRole("link", { name: "Stride Runner" }).count(), 0);
  await owner.go(`${I}/demand`);
  const pick = page.locator("main select").first();
  await pick.selectOption({ label: "Second" }).catch(async () => page.getByLabel("Branch").first().selectOption({ label: "Second" }));
  await until(() => page.url().includes("branch="), "the branch is in the address");
  await page.getByRole("link", { name: "Stride Runner" }).first().waitFor();
});

test("a product shows how its figures came about, and a new one what is missing", async () => {
  const { page } = owner;
  await owner.go(`${I}/products/${s.products.RUN1.id}`);
  await page.getByText(/Sold \d+ pairs in 4 weeks/).waitFor();
  await owner.go(`${I}/products/${s.products.SOLO1.id}`);
  await page.getByText(/5 days of history/).first().waitFor();
  assert.match(await page.locator("main").innerText(), /Insufficient data|Not enough data|No forecast/i);
});

test("a suggestion opens the order form filled in, and orders nothing by itself", async () => {
  const { page } = owner;
  await owner.go(`${I}/restock`);
  const row = page.getByRole("listitem").filter({ hasText: "Stride Runner" }).first();
  await row.getByText("Why", { exact: true }).click();
  await row.getByText(/expected|sells|reserve/i).nth(1).waitFor();
  await row.getByRole("checkbox").check();
  await page.getByRole("link", { name: "Prepare purchase order" }).click();
  await page.waitForURL(/purchases\/orders\/new/);
  // Next keeps the page before this one in the document, hidden.
  await page.getByText("Stride Runner").filter({ visible: true }).first().waitFor();
  const filled = await page.locator("main input").evaluateAll((l) => l.filter((x) => /^[1-9]\d*$/.test(x.value)).length);
  assert.ok(filled >= 1);
  assert.equal(await s.PurchaseOrder.countDocuments(), 0);
  await shot(owner, "intel-order");
});

test("a move between branches opens the transfer form, and moves nothing by itself", async () => {
  const { page } = owner;
  const before = await s.StockMovement.countDocuments();
  await owner.go(`${I}/branches`);
  await page.getByRole("region", { name: "From Second to Main" }).getByRole("link", { name: /transfer/i }).click();
  await page.waitForURL(/inventory\/transfers/);
  await page.getByText("Stride Runner").filter({ visible: true }).first().waitFor();
  assert.equal(await s.StockMovement.countDocuments(), before);
});

test("an alert can be seen, done and opened again, and the next calculation keeps it", async () => {
  const { page } = owner;
  const { IntelAlert } = models;
  await owner.go(`${I}/alerts`);
  const list = page.getByRole("region", { name: "Alerts" }).getByRole("listitem");
  await list.first().getByRole("button", { name: "Seen" }).click();
  await until(async () => (await IntelAlert.countDocuments({ status: "acknowledged" })) === 1, "it is marked as seen");
  await owner.go(`${I}/alerts`);
  await list.first().getByRole("button", { name: "Dismiss" }).click();
  await until(async () => (await IntelAlert.countDocuments({ status: "dismissed" })) === 1, "it is dismissed");
  const total = await IntelAlert.countDocuments();
  await page.getByRole("button", { name: "Calculate again" }).click();
  await until(async () => (await models.IntelRun.countDocuments({ shopId: s.alpha._id, status: "done" })) >= 2 || (await page.getByRole("button", { name: "Calculate again" }).isEnabled()), "it is calculated");
  assert.equal(await IntelAlert.countDocuments(), total, "no alert twice");
  await owner.go(`${I}/alerts?status=dismissed`);
  await list.first().getByRole("button", { name: "Open again" }).click();
  await until(async () => (await IntelAlert.countDocuments({ status: "dismissed" })) === 0, "it is open again");
});

test("the owner's settings are saved, and a wrong one is told", async () => {
  const { page } = owner;
  await owner.go(`${I}/accuracy`);
  await page.getByLabel("Name").fill("Village fair");
  await page.getByLabel("First day").fill("2027-01-14");
  await page.getByLabel("Last day").fill("2027-01-10");
  await page.getByRole("button", { name: "Add dates" }).click();
  await page.getByText("The last day is before the first.").waitFor();
  await page.getByLabel("Last day").fill("2027-01-16");
  await page.getByRole("button", { name: "Add dates" }).click();
  await until(async () => (await s.Shop.findById(s.alpha._id).lean()).intelligence?.events?.length === 1, "the dates are saved");
});

test("the manager sees no costs, staff see nothing of it, another shop sees nothing at all", async () => {
  const manager = await app.device("manager");
  await manager.go(`${I}/restock`);
  await manager.page.getByRole("heading", { name: "Order now" }).waitFor();
  assert.doesNotMatch(await manager.page.locator("main").innerText(), /Estimated cost|at cost|Second/);
  const staff = await app.device("staff");
  for (const p of ["", "/restock", `/products/${s.products.RUN1.id}`]) {
    await staff.go(I + p);
    await staff.page.locator("h1").first().waitFor();
    assert.doesNotMatch(await staff.page.locator("body").innerText(), /Likely to sell|Order now|Expected|expected in 30 days/);
  }
  await staff.go(W);
  assert.equal(await staff.page.getByRole("link", { name: /Retail intelligence/i }).count(), 0);
  const other = await app.device("other");
  await other.go(I);
  await other.page.locator("body").waitFor();
  assert.doesNotMatch(await other.page.locator("body").innerText(), /Stride Runner|Likely to sell/);
});

test("without internet a page says so, and no figure stays behind in the offline store", async () => {
  const { page } = owner;
  await owner.go(I);
  await page.getByRole("heading", { name: "Order first" }).waitFor();
  const kept = await page.evaluate(async () => {
    const out = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url);
    return out;
  });
  assert.ok(!kept.some((u) => /\/intelligence|\/visual|\.onnx/.test(u)), kept.filter((u) => /intelligence|visual/.test(u)).join());
  app.net(false);
  await owner.go(I).catch(() => {});
  assert.doesNotMatch(await page.locator("body").innerText().catch(() => ""), /Likely to sell in/);
  app.net(true);
  await owner.go(I);
  await page.getByRole("heading", { name: "Order first" }).waitFor();
});
