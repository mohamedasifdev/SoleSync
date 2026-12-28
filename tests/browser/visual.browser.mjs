/**
 * Picture search in a real Chrome with the real model, against the production
 * build. The "shoes" are DRAWN shapes, so this proves the workings and says
 * nothing about how well real shoes are found. Needs public/models (npm run
 * vision:model). The camera is Chrome's own test picture, not a real camera.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { openApp, until } from "../support/browser.mjs";

let app, s, owner, VisualEmbedding;
const W = "/w/test-alpha";
const PAGE = `${W}/visual-search`;
const shot = (d, name) => (process.env.SHOTS ? d.page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }) : null);
const KINDS = [["Red Trainer", "#c02020", "trainer"], ["Black Boot", "#181818", "boot"], ["Tan Slipper", "#c79a5b", "slipper"], ["Blue Heel", "#2040c0", "heel"]];
const products = [];
const pictures = new Map();
let photos;

/** Draws a shoe-like shape. turned: a second view of the same one. */
const draw = (page, colour, kind, { turned = false, blur = 0, side = 640 } = {}) =>
  page.evaluate(async ([colour, kind, turned, blur, side]) => {
    const c = new OffscreenCanvas(side, side);
    const x = c.getContext("2d");
    x.fillStyle = "#fff";
    x.fillRect(0, 0, side, side);
    x.scale(side / 640, side / 640);
    x.filter = blur ? `blur(${blur}px)` : "none";
    if (turned) {
      x.translate(330, 300);
      x.rotate(-0.09);
      x.scale(0.88, 0.9);
      x.translate(-320, -320);
    }
    const shape = (...p) => {
      x.beginPath();
      x.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 4) x.quadraticCurveTo(p[i], p[i + 1], p[i + 2], p[i + 3]);
      x.closePath();
      x.fill();
    };
    x.fillStyle = colour;
    if (kind === "trainer") {
      shape(120, 240, 180, 330, 280, 250, 420, 360, 560, 380, 570, 440, 110, 445, 100, 340, 120, 240);
      x.fillStyle = "#eee"; x.fillRect(100, 440, 475, 40);
      x.strokeStyle = "#fff"; x.lineWidth = 9;
      for (let i = 0; i < 5; i++) {
        x.beginPath();
        x.moveTo(270 + i * 28, 275 + i * 20);
        x.lineTo(310 + i * 28, 262 + i * 24);
        x.stroke();
      }
    } else if (kind === "boot") {
      x.fillRect(150, 90, 170, 340); shape(150, 300, 380, 300, 520, 380, 560, 420, 540, 450, 150, 450, 150, 300);
      x.fillRect(140, 450, 420, 30); x.fillRect(140, 470, 110, 40);
    } else if (kind === "slipper") {
      x.fillStyle = "#6b4a24"; shape(80, 440, 300, 410, 560, 430, 590, 470, 560, 480, 100, 480, 80, 440);
      x.fillStyle = colour; shape(300, 430, 340, 300, 470, 340, 540, 380, 530, 435, 400, 440, 300, 430);
    } else {
      shape(110, 200, 200, 330, 330, 370, 480, 440, 580, 450, 560, 480, 300, 480, 200, 400, 110, 200); x.fillRect(120, 230, 18, 250);
    }
    const b = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    let out = "";
    for (let i = 0; i < b.length; i += 8192) out += String.fromCharCode(...b.subarray(i, i + 8192));
    return btoa(out);
  }, [colour, kind, turned, blur, side]).then((t) => Buffer.from(t, "base64"));

const open = async (who, more) => {
  const d = await app.device(who, more);
  d.sent = [];
  d.ctx.on("request", (r) => r.method() === "POST" && d.sent.push({ url: r.url().replace(app.base, ""), size: r.postDataBuffer()?.length ?? 0, type: r.headers()["content-type"] ?? "" }));
  await d.ctx.route("https://res.cloudinary.com/**", (r) => {
    const body = pictures.get(r.request().url().match(/([a-f0-9]{24})\.jpg/)?.[1]);
    return body ? r.fulfill({ body, contentType: "image/png", headers: { "access-control-allow-origin": "*" } }) : r.abort();
  });
  return d;
};
const choose = async (d, buffer, name = "photo.png", mimeType = "image/png") => {
  const input = d.page.getByLabel("Choose a photo").first();
  // A file chosen before the page has come to life would go unnoticed.
  await until(() => input.evaluate((e) => Object.keys(e).some((k) => k.startsWith("__reactProps"))), "the page is ready");
  await input.setInputFiles({ name, mimeType, buffer });
};
const first = (d) => d.page.locator("h3").first().innerText();
const answered = (d) => d.page.getByText("the most alike first").waitFor({ timeout: 45_000 });

before(async () => {
  app = await openApp("browser_visual");
  s = app.s;
  ({ VisualEmbedding } = await import("@/models/Intelligence"));
  const { Product } = await import("@/models/Product");
  const ctx = await s.as("owner");
  for (const [i, [name]] of KINDS.entries()) {
    const p = await s.product(ctx, `DRAW-${i + 1}`, { name }, i === 1 ? 0 : 3);
    const asset = new s.mongoose.Types.ObjectId();
    await Product.updateOne({ _id: p.id }, { $set: { images: [{ assetId: asset, publicId: `x/${asset}`, url: `https://res.cloudinary.com/demo/image/upload/v1/x/${asset}.jpg` }] } });
    products.push({ ...p, asset: String(asset) });
  }
  owner = await open("owner", { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  for (const [i, [, colour, kind]] of KINDS.entries()) pictures.set(products[i].asset, await draw(owner.page, colour, kind));
  photos = await Promise.all(KINDS.map(([, colour, kind]) => draw(owner.page, colour, kind, { turned: true })));
});
after(() => app?.close());

test("nothing is prepared until the owner agrees; staff are told to ask", async () => {
  const staff = await open("staff");
  await staff.go(PAGE);
  await staff.page.getByText("Picture search is not set up yet").waitFor();
  await staff.stop();
  await owner.go(PAGE);
  await owner.page.getByRole("button", { name: /^Prepare/ }).waitFor();
  assert.equal(await VisualEmbedding.countDocuments(), 0);
  await owner.page.getByRole("button", { name: /^Prepare/ }).click();
  await owner.page.getByText("All set.").waitFor({ timeout: 90_000 });
  assert.equal(await VisualEmbedding.countDocuments({ shopId: s.alpha._id, status: "ready" }), 4);
});

test("an uploaded photo finds its product, and never leaves the device", async () => {
  owner.sent.length = 0;
  for (const [i, [name]] of KINDS.entries()) {
    const reply = owner.page.waitForResponse((r) => r.url().endsWith("/visual/search"), { timeout: 45_000 });
    await choose(owner, photos[i]);
    const { hits } = await (await reply).json();
    assert.equal(hits[0]?.name, name);
    await until(async () => (await first(owner)) === name, `${name} is shown first`);
  }
  assert.ok(owner.sent.length >= 4);
  for (const r of owner.sent.filter((r) => /visual/.test(r.url))) assert.ok(r.url.endsWith("/visual/search") && r.size < 2500 && r.type.startsWith("application/json"), JSON.stringify(r));
  assert.ok(!owner.sent.some((r) => r.size > 20_000));
  await shot(owner, "visual-results");
});

test("filters narrow the answer without reading the photo again", async () => {
  const { page } = owner;
  await choose(owner, photos[1]);
  await answered(owner);
  assert.match(await page.locator("main").innerText(), /Out of stock/);
  await page.getByLabel("In stock").check();
  await until(async () => (await page.locator("h3").allInnerTexts()).every((n) => n !== "Black Boot"), "what is out of stock is left out");
  await page.getByLabel("Price from").fill("900000");
  await page.getByLabel("Price from").press("Enter");
  await page.getByText("Nothing alike with these filters").waitFor();
  await page.getByRole("button", { name: "Remove filters" }).click();
  await until(async () => (await first(owner)) === "Black Boot", "all are back");
});

test("a part of the photo can be searched, and the photo can be removed", async () => {
  const { page } = owner;
  await page.getByRole("button", { name: "Choose a part" }).click();
  const box = await page.getByTestId("preview").boundingBox();
  const reply = page.waitForResponse((r) => r.url().endsWith("/visual/search"));
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.95, box.y + box.height * 0.9, { steps: 5 });
  await page.mouse.up();
  assert.equal((await reply).status(), 200);
  await page.getByRole("button", { name: "Use the whole photo" }).waitFor();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("heading", { name: "Find a shoe from its picture" }).waitFor();
  assert.equal(await page.getByTestId("preview").count(), 0);
});

test("poor and wrong files are told in plain words", async () => {
  const { page } = owner;
  await choose(owner, Buffer.from("not a picture"), "x.jpg", "image/jpeg");
  await page.getByText("This picture could not be opened").waitFor();
  await choose(owner, Buffer.from("%PDF-1.4"), "x.pdf", "application/pdf");
  await page.getByText("This picture could not be opened").waitFor();
  await choose(owner, await draw(page, "#c02020", "trainer", { blur: 30 }));
  await page.getByText("The photo looks blurred.", { exact: false }).waitFor();
  await choose(owner, await draw(page, "#c02020", "trainer", { side: 20 }));
  await page.getByText("The picture is too small").waitFor();
});

test("the camera takes one photo and is switched off", async () => {
  const { page } = owner;
  await page.evaluate(() => {
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.tracks = [];
    navigator.mediaDevices.getUserMedia = async (c) => {
      const st = await get(c);
      window.tracks.push(...st.getTracks());
      return st;
    };
  });
  const live = () => page.evaluate(() => window.tracks.filter((t) => t.readyState === "live").length);
  await page.getByRole("button", { name: /Use camera|New photo/ }).click();
  const take = page.getByRole("button", { name: "Take photo" });
  await until(() => take.isEnabled(), "the camera is on");
  assert.equal(await live(), 1);
  const reply = page.waitForResponse((r) => r.url().endsWith("/visual/search"));
  await take.click();
  assert.equal((await reply).status(), 200);
  assert.equal(await live(), 0);
  await page.getByAltText("Your photo").waitFor();
});

test("products like one of the shop, and on to the bill", async () => {
  const { page } = owner;
  await owner.go(`${W}/products/${products[0].id}`);
  await page.getByRole("link", { name: "Find similar" }).click();
  await page.getByText("Products like Red Trainer").waitFor();
  await page.getByText("the most alike first").or(page.getByText("Nothing in this shop looks like it")).waitFor();
  assert.ok(!(await page.locator("h3").allInnerTexts()).includes("Red Trainer"), "not the product itself");
  await choose(owner, photos[0]);
  await until(async () => (await first(owner).catch(() => "")) === "Red Trainer", "it is found");
  await page.getByRole("link", { name: "Bill it" }).first().click();
  await page.waitForURL(/billing\?q=DRAW-1/);
  await page.getByText("Red Trainer").first().waitFor();
  assert.equal(await s.Sale.countDocuments(), 0);
});

test("a cashier searches on a phone and sees no cost; another shop gets nothing", async () => {
  const staff = await open("staff", { viewport: { width: 390, height: 844 } });
  await staff.go(PAGE);
  await choose(staff, photos[2]);
  await answered(staff);
  assert.equal(await first(staff), "Tan Slipper");
  assert.equal(await staff.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.doesNotMatch(await staff.page.locator("main").innerText(), /cost|margin|profit/i);
  await shot(staff, "visual-phone");
  const other = await open("other");
  const status = (await other.ctx.request.post(`${app.base}/api${W}/visual/search`, { data: {}, headers: { origin: app.base } })).status();
  assert.ok([403, 404].includes(status), String(status));
});

test("without internet the search says so; nothing private is kept for offline use", async () => {
  const { page } = owner;
  await owner.go(PAGE);
  await choose(owner, photos[3]);
  await answered(owner);
  app.net(false);
  await choose(owner, photos[0]);
  await page.getByText("No connection", { exact: true }).waitFor();
  app.net(true);
  await page.getByRole("button", { name: "Try again" }).click();
  await until(async () => (await first(owner).catch(() => "")) === "Red Trainer", "it works again");
  const kept = await page.evaluate(async () => {
    const out = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(`${k} ${new URL(r.url).pathname}`);
    return out;
  });
  assert.ok(!kept.some((u) => /visual-search|\/api\//.test(u)), kept.join("\n"));
  assert.ok(!kept.some((u) => /offline|shell|counter/.test(u.split(" ")[0]) && /\.wasm|\.onnx/.test(u)));
  assert.deepEqual(owner.errors, []);
});

test("turning it off deletes what was prepared", async () => {
  const { page } = owner;
  await owner.go(PAGE);
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn off", exact: true }).click();
  await until(async () => (await VisualEmbedding.countDocuments({ shopId: s.alpha._id })) === 0, "the numbers are deleted");
});
