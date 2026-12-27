import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openApp, PIN, prepareCounter, sell, unlock, until } from "../support/browser.mjs";
import { allow } from "../support/counter.mjs";

/** Scanning, holding, logging out and several devices, in a real Chrome with the connection really cut. The camera is Chrome's pretend one, showing a film. */
let app, s, p, staff, video;
const W = "/w/test-alpha";
before(async () => {
  app = await openApp("browser_devices");
  s = app.s;
  await allow(s);
  await s.ShopMembership.updateOne({ shopId: s.alpha._id, userId: s.people.staff._id }, { extraPermissions: ["offline.use"] });
  p = await s.product(await s.as("owner"), "BR-1");
});
after(async () => {
  await app?.close();
  if (video) await rm(path.dirname(video), { recursive: true, force: true });
});

const qty = async (v) => (await s.Inventory.findOne({ branchId: s.main._id, variantId: v._id }).lean()).quantity;
const cut = async (d, on) => { app.net(!on); await d.setOffline(on); };

/** A film of one QR code, for Chrome's pretend camera. */
async function film(text) {
  const { default: qrcode } = await import("qrcode-generator");
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const [w, h, n] = [640, 480, qr.getModuleCount()];
  const cell = Math.floor(360 / n);
  const [left, top] = [Math.floor((w - n * cell) / 2), Math.floor((h - n * cell) / 2)];
  const y = Buffer.alloc(w * h, 235);
  for (let r = 0; r < n * cell; r++) for (let c = 0; c < n * cell; c++) if (qr.isDark(Math.floor(r / cell), Math.floor(c / cell))) y[(top + r) * w + left + c] = 16;
  const frame = Buffer.concat([Buffer.from("FRAME\n"), y, Buffer.alloc((w * h) / 2, 128)]);
  const file = path.join(await mkdtemp(path.join(tmpdir(), "solesync-film-")), "code.y4m");
  await writeFile(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
  return file;
}

test("the camera reader, a keyboard scanner and a held bill work without a connection", async () => {
  video = await film(`SSP1-${String(p.v["7T"]._id).toUpperCase()}`);
  staff = await app.device("staff", { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`], permissions: ["camera"] });
  await prepareCounter(staff, "test-alpha");
  await staff.go(`${W}/billing`);
  await staff.page.getByRole("button", { name: /^Add Shoe BR-1, Tan, size 8/ }).waitFor();
  await cut(staff, true);
  await staff.page.getByText(/You are offline/).first().waitFor();
  await staff.page.locator("body").click({ position: { x: 5, y: 400 } });
  await staff.page.keyboard.type(p.v["8T"].internalBarcode, { delay: 5 });
  await staff.page.keyboard.press("Enter");
  await staff.page.getByText("Added to the bill.").waitFor();
  // The page is loaded again without a connection, so the reader itself must come from the device.
  await staff.go(`${W}/billing`);
  await unlock(staff.page);
  await staff.page.getByRole("button", { name: "Scan with camera" }).click();
  await staff.page.getByText("Shoe BR-1, Tan, size 7", { exact: false }).first().waitFor();
  await staff.page.getByRole("button", { name: "Close camera" }).click();
  await staff.page.getByRole("button", { name: "Hold", exact: true }).click();
  await staff.page.getByRole("dialog").getByRole("button", { name: /Hold/ }).last().click();
  await staff.page.getByRole("button", { name: "Held on this device (1)" }).click();
  await staff.page.getByRole("dialog").getByRole("button", { name: "Open", exact: true }).click();
  await staff.page.getByRole("button", { name: /^Take payment/ }).waitFor();
  await staff.page.getByRole("button", { name: "Clear", exact: true }).click();
  await staff.page.getByRole("dialog").getByRole("button", { name: "Clear bill" }).click();
  await cut(staff, false);
});

test("logging out with an unsent bill warns, keeps it, and locks the device", async () => {
  await staff.go(`${W}/billing`);
  await staff.page.getByRole("button", { name: /^Add Shoe BR-1, Black, size 8/ }).waitFor();
  // Only the synchronizing address fails, so the bill stays while everything else works.
  await staff.ctx.route("**/offline/sync", (r) => r.abort());
  await cut(staff, true);
  await staff.page.getByText(/You are offline/).first().waitFor();
  const ref = await sell(staff.page, "Shoe BR-1, Black, size 8");
  await cut(staff, false);
  await staff.go(`${W}/billing`);
  // The server answers but synchronizing does not: tried again with a growing wait, not in a loop.
  await staff.page.waitForTimeout(6000);
  const attempts = await staff.page.evaluate(async () => {
    const { name } = (await indexedDB.databases()).find((d) => d.name.startsWith("solesync-offline:"));
    const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
    const all = await new Promise((ok) => { const r = db.transaction("sales").objectStore("sales").getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
    return Math.max(...all.map((x) => x.attempts));
  });
  assert.ok(attempts >= 1 && attempts <= 4, `tried ${attempts} times`);
  await staff.page.getByRole("button", { name: /^Account menu/ }).first().click();
  await staff.page.getByText("Log out", { exact: true }).first().click();
  await staff.page.getByText("Some bills are only on this device").waitFor({ timeout: 40_000 });
  await staff.page.getByRole("button", { name: "Log out anyway" }).click();
  await staff.page.waitForURL((u) => !u.pathname.startsWith("/w/"));
  const left = await staff.page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name).filter((n) => n.startsWith("solesync-offline:"));
    const db = await new Promise((ok) => { const r = indexedDB.open(names[0]); r.onsuccess = () => ok(r.result); });
    const count = (t) => new Promise((ok) => { const r = db.transaction(t).objectStore(t).count(); r.onsuccess = () => ok(r.result); });
    const out = { databases: names.length, products: await count("products"), customers: await count("customers"), sales: await count("sales") };
    db.close();
    return out;
  });
  assert.equal(left.databases, 1);
  assert.equal(left.products, 0);
  assert.equal(left.customers, 0);
  assert.ok(left.sales > 0);
  await cut(staff, true);
  await staff.go("/offline");
  await staff.page.getByText(/1 bill of Test Staff .* is safe on this device/).waitFor();
  assert.equal(await staff.page.getByLabel("PIN of this device").count(), 0, "locked until the next login");

  // Someone else logs in on the same browser: they never see or send it.
  await cut(staff, false);
  await staff.ctx.unroute("**/offline/sync");
  await staff.login("manager");
  await staff.go(`${W}/billing`);
  await staff.page.waitForTimeout(3000);
  assert.equal(await s.Sale.countDocuments({ "offline.reference": ref }), 0);
  // The same person logs in again, and it goes.
  await staff.login("staff");
  await staff.go(`${W}/billing`);
  await until(() => s.Sale.countDocuments({ "offline.reference": ref }), "the kept bill on the server");
  assert.deepEqual(staff.errors, []);
});

test("two devices without a connection cannot sell more than there is", async () => {
  const q = await s.product(await s.as("owner"), "BR-2", {}, 3);
  const owner = await app.device("owner");
  await staff.go(`${W}/offline`);
  const again = staff.page.getByRole("button", { name: "Prepare this device" }).first();
  await staff.page.getByRole("button", { name: /Prepare this device|Refresh data/ }).first().waitFor();
  if (await again.count()) {
    await again.click();
    const box = staff.page.getByRole("dialog");
    if (await box.getByLabel("PIN again").count()) { await box.getByLabel("Choose a PIN, 6 to 8 digits").fill(PIN); await box.getByLabel("PIN again").fill(PIN); }
    await box.getByRole("button", { name: "Prepare this device" }).click();
    await box.getByRole("button", { name: "Done" }).click({ timeout: 60_000 });
  }
  await staff.page.getByRole("button", { name: "Refresh data" }).click();
  await staff.page.getByText("downloaded again").waitFor();
  await prepareCounter(owner, "test-alpha", "Back desk");
  for (const d of [staff, owner]) { await d.go(`${W}/billing`); await d.page.getByRole("button", { name: /^Add Shoe BR-2, Black, size 7/ }).waitFor(); }
  app.net(false);
  let sold = 0;
  for (const d of [staff, owner]) {
    await d.setOffline(true);
    await d.page.getByText(/You are offline/).first().waitFor();
    const size = d.page.getByRole("button", { name: /^Add Shoe BR-2, Black, size 7/ });
    const can = Number(/(\d+) left/.exec(await size.getAttribute("aria-label"))?.[1] ?? 0);
    if (can) await sell(d.page, "Shoe BR-2, Black, size 7", can);
    sold += can;
  }
  assert.ok(sold >= 1 && sold <= 3, `sold ${sold}`);
  app.net(true);
  for (const d of [staff, owner]) await d.setOffline(false);
  await until(async () => (await qty(q.v["7B"])) === 3 - sold, "both devices synchronized");
  assert.equal(await s.OfflineOperation.countDocuments({ status: "review" }), 0);
  await owner.stop();
});

