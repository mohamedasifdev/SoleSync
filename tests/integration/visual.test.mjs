/**
 * Picture search on the server: preparing, comparing, filters, and who may do
 * what. The numbers here are made up at random; how well the real model finds
 * shoes is measured separately (docs/visual-search.md).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openShop } from "../support/shop.mjs";
import { random } from "../support/demand.mjs";

let s, owner, staff, V, M, Emb, Product, api, Types;
const items = {};
const rnd = random(5);
const r = () => rnd.next();
const vec = () => Array.from({ length: 768 }, () => r() - 0.5);
/** A picture `share` like another one: 1 is the same. */
const near = (v, share) => v.map((x) => x * share + (r() - 0.5) * (1 - share));
const packed = (v) => M.toBase64(M.pack(v));
const A = vec();

async function withPicture(ctx, article, v, more = {}, stock = 3) {
  const p = await s.product(ctx, article, { name: `Shoe ${article}`, ...more }, stock);
  const assetId = new Types.ObjectId();
  await Product.updateOne({ _id: p.id }, { $set: { images: [{ assetId, publicId: `t/${assetId}`, url: `https://res.cloudinary.com/demo/image/upload/v1/t/${assetId}.jpg` }] } });
  return (items[article] = { ...p, assetId: String(assetId), v });
}
const row = (i) => ({ productId: i.id, assetId: i.assetId, vector: packed(i.v) });

before(async () => {
  s = await openShop("visual");
  Types = s.mongoose.Types;
  V = await import("@/lib/visual");
  M = await import("@/lib/visual/model");
  ({ VisualEmbedding: Emb } = await import("@/models/Intelligence"));
  ({ Product } = await import("@/models/Product"));
  owner = await s.as("owner");
  await withPicture(owner, "SAME", near(A, 0.9));
  await withPicture(owner, "LIKE", near(A, 0.75), {}, 0);
  await withPicture(owner, "FAR", vec());
  await withPicture(owner, "BAD", vec());
  staff = await s.as("staff");
  api = {
    search: (await import("@/app/api/w/[slug]/visual/search/route")).POST,
    list: (await import("@/app/api/w/[slug]/visual/pictures/route")).GET,
    save: (await import("@/app/api/w/[slug]/visual/pictures/route")).POST,
  };
});
after(() => s?.close());

test("numbers are packed to 768 bytes and keep their likeness", () => {
  const v = vec();
  const p = M.pack(v);
  assert.equal(p.byteLength, 768);
  assert.deepEqual(M.fromBase64(M.toBase64(p)), p);
  const exact = (a, b) => a.reduce((n, x, i) => n + x * b[i], 0) / Math.hypot(...a) / Math.hypot(...b);
  const w = near(v, 0.7);
  assert.ok(Math.abs(M.cosine(p, M.pack(w)) - exact(v, w)) < 0.01);
  assert.equal(M.pack(new Array(768).fill(0)), null);
  assert.equal(M.pack([1, 2, 3]), null);
  for (const bad of ["", "abc", "A".repeat(1024), "/".repeat(1024), `${M.toBase64(p).slice(0, -4)}<b>=`]) assert.equal(M.fromBase64(bad), null, bad.slice(0, 8));
});

test("nothing is prepared before the owner agrees", async () => {
  const i = await V.visualIndex(owner, 10);
  assert.deepEqual([i.on, i.total, i.ready, i.pending], [false, 4, 0, 4]);
  assert.equal(await V.savePicture(owner, [row(items.SAME)]), null);
  assert.equal(await Emb.countDocuments(), 0);
});

test("agreeing, in a shop that never saved a choice before", async () => {
  const { savePictures, savePlan } = await import("@/lib/intelligence/save");
  await s.Shop.updateOne({ _id: s.alpha._id }, { $set: { intelligence: null } });
  assert.ok((await savePictures(owner, true)).ok);
  await savePlan(owner, { leadDays: 9, coverDays: 20 });
  const saved = (await s.Shop.findById(s.alpha._id).lean()).intelligence;
  assert.deepEqual([saved.pictures, saved.leadDays, saved.coverDays], [true, 9, 20]);
});

test("pictures are prepared once, failures are tried a few times and then left", async () => {
  const saved = await V.savePicture(owner, [row(items.SAME), row(items.LIKE), row(items.FAR), { productId: items.BAD.id, assetId: items.BAD.assetId, reason: "picture" }]);
  assert.deepEqual(saved, { saved: 4, refused: 0 });
  let i = await V.visualIndex(owner, 10);
  assert.deepEqual([i.ready, i.pending, i.failed], [3, 1, 0]);
  assert.equal(i.next[0].assetId, items.BAD.assetId);
  for (let n = 0; n < 2; n++) await V.savePicture(owner, [{ productId: items.BAD.id, assetId: items.BAD.assetId, reason: "picture" }]);
  i = await V.visualIndex(owner, 10);
  assert.deepEqual([i.pending, i.failed, i.next.length], [0, 1, 0]);
  await V.retryPictures(owner);
  assert.equal((await V.visualIndex(owner)).pending, 1);
  // A late failure must not throw away numbers that are there.
  await V.savePicture(owner, [{ productId: items.SAME.id, assetId: items.SAME.assetId, reason: "picture" }]);
  assert.equal((await Emb.findOne({ assetId: items.SAME.assetId }).lean()).status, "ready");
});

test("the nearest come first, and unlike ones are not shown", async () => {
  const a = await V.searchByPicture(owner, { vector: packed(A) });
  assert.ok(a.ok);
  assert.deepEqual(a.hits.map((h) => h.article), ["SAME", "LIKE"]);
  assert.equal(a.hits[0].likeness, "high");
  assert.ok(a.hits[0].image.includes(items.SAME.assetId));
  assert.ok(a.hits[0].sku && a.hits[0].branches.length === 1);
  assert.ok(!/cost|purchase/i.test(JSON.stringify(a)), "no costs");
  const b = await V.searchByPicture(owner, { product: items.SAME.id });
  assert.deepEqual(b.hits.map((h) => h.article), ["LIKE"], "the product itself is left out");
  assert.equal((await V.searchByPicture(owner, { product: items.BAD.id })).code, "unprepared");
});

test("filters narrow the results without changing their order", async () => {
  const find = async (f) => (await V.searchByPicture(owner, { vector: packed(A), ...f })).hits.map((h) => h.article);
  assert.deepEqual(await find({ onlyInStock: true }), ["SAME"]);
  assert.deepEqual(await find({ size: items.SAME.list[0].size }), ["SAME", "LIKE"]);
  assert.deepEqual(await find({ size: "99" }), []);
  assert.deepEqual(await find({ colour: "no such colour" }), []);
  assert.deepEqual(await find({ maxPaise: 1 }), []);
  assert.deepEqual(await find({ category: String(new Types.ObjectId()) }), []);
  assert.deepEqual(await find({ brand: String(new Types.ObjectId()) }), []);
});

test("another shop's pictures are never searched, saved to, or listed", async () => {
  const other = await s.as("other");
  const { savePictures } = await import("@/lib/intelligence/save");
  await savePictures(other, true);
  assert.deepEqual((await V.searchByPicture(other, { vector: packed(A) })).hits, []);
  assert.equal((await V.searchByPicture(other, { product: items.SAME.id })).code, "product");
  assert.deepEqual(await V.savePicture(other, [row(items.SAME)]), { saved: 0, refused: 1 });
  assert.equal((await V.visualIndex(other, 10)).total, 0);
  assert.equal(await Emb.countDocuments({ shopId: other.shop.id }), 0);
});

test("a replaced, removed or archived picture is not found any more", async () => {
  const { releaseImages } = await import("@/lib/inventory/media");
  const old = items.LIKE;
  await withPicture(owner, "NEXT", near(A, 0.8));
  await V.savePicture(owner, [row(items.NEXT)]);
  await releaseImages(owner.shop.id, [new Types.ObjectId(old.assetId)]);
  assert.equal(await Emb.countDocuments({ assetId: old.assetId }), 0);
  await Product.updateOne({ _id: old.id }, { $set: { images: [] } });
  const find = async () => (await V.searchByPicture(owner, { vector: packed(A) })).hits.map((h) => h.article);
  assert.deepEqual(await find(), ["SAME", "NEXT"]);
  await Product.updateOne({ _id: items.NEXT.id }, { $set: { status: "archived" } });
  assert.deepEqual(await find(), ["SAME"]);
});

test("numbers of an earlier model are not compared, and go when the new ones are complete", async () => {
  await Emb.create({ shopId: owner.shop.id, productId: items.FAR.id, assetId: items.FAR.assetId, model: "older", status: "ready", vector: Buffer.from(M.pack(A).buffer) });
  assert.deepEqual((await V.searchByPicture(owner, { vector: packed(A) })).hits.map((h) => h.article), ["SAME"]);
  await V.savePicture(owner, [row(items.BAD)]);
  assert.equal(await Emb.countDocuments({ model: "older" }), 0);
});

test("the addresses check who asks and what is sent", async () => {
  const params = Promise.resolve({ slug: "test-alpha" });
  const call = (f, body, type = "application/json") => f(Object.assign(new Request("http://x/", { method: "POST", headers: { "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) })), { params });
  const { NextRequest } = await import("next/server.js");
  const list = () => api.list(new NextRequest("http://x/"), { params });
  await s.as("staff");
  assert.equal((await call(api.search, { vector: packed(A) })).status, 200);
  assert.equal((await call(api.search, {})).status, 400);
  assert.equal((await call(api.search, { vector: packed(A), product: items.SAME.id })).status, 400);
  assert.equal((await call(api.search, { vector: packed(A), shopId: "x" })).status, 400);
  assert.equal((await call(api.search, { vector: packed(A) }, "text/plain")).status, 415);
  assert.equal((await call(api.search, { vector: "A".repeat(1024) })).status, 422);
  assert.equal((await list()).status, 403, "a cashier cannot prepare pictures");
  assert.equal((await call(api.save, { rows: [row(items.SAME)] })).status, 403);
  await s.as("other");
  assert.equal((await call(api.search, { vector: packed(A) })).status, 404, "a stranger learns nothing");
  await s.as("owner");
  const i = await (await list()).json();
  assert.equal(i.on, true);
  assert.equal((await call(api.save, { rows: [] })).status, 400);
  assert.equal((await call(api.save, { rows: Array.from({ length: 17 }, () => row(items.SAME)) })).status, 400);
  void staff;
});

test("turning it off deletes what was prepared", async () => {
  await V.forgetPictures(owner);
  assert.equal(await Emb.countDocuments({ shopId: owner.shop.id }), 0);
});
