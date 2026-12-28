import "server-only";
import { Types } from "mongoose";
import { intelOf } from "@/lib/intelligence/settings";
import { findAvailable, type AvailableProduct } from "@/lib/inventory/availability";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { VisualEmbedding } from "@/models/Intelligence";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { Shop } from "@/models/Shop";
import { cosine, FLOOR, fromBase64, likeness, norm, VISION, type PendingPicture, type VisualHit, type VisualIndex } from "./model";

/**
 * Finding products that look like a picture. The browser turns pictures into
 * numbers; here they are kept per shop and compared. Every read names the
 * member's own shop, so one shop can never see or match another's pictures.
 */

/** Pictures tried this often without success are left alone until somebody asks for them again. */
const MAX_TRIES = 3;
/** Pictures looked at in one shop. Far above a shoe shop's catalogue. */
const MAX_PICTURES = 20_000;

type Picture = { productId: string; assetId: string; url: string };
async function pictures(shopId: Types.ObjectId, productId?: Types.ObjectId): Promise<Picture[]> {
  const list = await Product.find({ shopId, status: "active", "images.0": { $exists: true }, ...(productId ? { _id: productId } : {}) })
    .select("images.assetId images.url")
    .sort({ _id: 1 })
    .limit(MAX_PICTURES)
    .lean();
  return list.flatMap((p) => (p.images ?? []).map((i) => ({ productId: String(p._id), assetId: String(i.assetId), url: i.url }))).slice(0, MAX_PICTURES);
}

/** How far the shop's pictures are prepared, and optionally the next ones to do. */
export async function visualIndex(ctx: WorkspaceContext, next = 0, product?: string): Promise<VisualIndex & { next: PendingPicture[] }> {
  const shopId = ctx.shop.id;
  const productId = product && Types.ObjectId.isValid(product) ? new Types.ObjectId(product) : undefined;
  const [shop, all, rows] = await Promise.all([
    Shop.findById(shopId).select("intelligence").lean(),
    pictures(shopId, productId),
    VisualEmbedding.find({ shopId, model: VISION.id, ...(productId ? { productId } : {}) }).select("assetId status tries updatedAt").lean(),
  ]);
  const have = new Map(rows.map((r) => [String(r.assetId), r]));
  let [ready, failed] = [0, 0];
  const todo: Picture[] = [];
  let updated = 0;
  for (const p of all) {
    const r = have.get(p.assetId);
    if (r) updated = Math.max(updated, r.updatedAt.getTime());
    if (r?.status === "ready") ready++;
    else if (r && r.tries >= MAX_TRIES) failed++;
    else todo.push(p);
  }
  // Pictures that failed before come last, so that one bad file does not hold up the rest.
  todo.sort((a, b) => (have.get(a.assetId)?.tries ?? 0) - (have.get(b.assetId)?.tries ?? 0));
  return { on: intelOf(shop?.intelligence).pictures, total: all.length, ready, failed, pending: todo.length, updatedAt: updated ? new Date(updated).toISOString() : null, next: todo.slice(0, next) };
}

export type SaveRow = { productId: string; assetId: string; vector?: string; reason?: string };
/** Keeps what the browser worked out. A picture must still be on a product of this shop. */
export async function savePicture(ctx: WorkspaceContext, rows: SaveRow[]): Promise<{ saved: number; refused: number } | null> {
  const shopId = ctx.shop.id;
  const shop = await Shop.findById(shopId).select("intelligence").lean();
  if (!intelOf(shop?.intelligence).pictures) return null;
  const products = await Product.find({ shopId, _id: { $in: rows.map((r) => new Types.ObjectId(r.productId)) } }).select("images.assetId").lean();
  const real = new Set(products.flatMap((p) => (p.images ?? []).map((i) => `${p._id}:${i.assetId}`)));
  const now = new Date();
  const ops = rows.flatMap((r) => {
    const vector = r.vector ? fromBase64(r.vector) : null;
    if (!real.has(`${r.productId}:${r.assetId}`) || (r.vector && !vector)) return [];
    const key = { shopId, assetId: new Types.ObjectId(r.assetId), model: VISION.id };
    const set = { productId: new Types.ObjectId(r.productId), updatedAt: now };
    return [
      vector
        ? { updateOne: { filter: key, update: { $set: { ...set, status: "ready" as const, vector: Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength), reason: "" }, $setOnInsert: { tries: 1 } }, upsert: true } }
        : // A failure never replaces good numbers.
          { updateOne: { filter: { ...key, status: "failed" as const }, update: { $set: { ...set, vector: null, reason: (r.reason ?? "").slice(0, 40) }, $inc: { tries: 1 } }, upsert: true } },
    ];
  });
  if (ops.length)
    await VisualEmbedding.bulkWrite(ops, { ordered: false }).catch((e: { code?: number }) => {
      // Two browsers finished the same picture at once: the first one stands.
      if (e.code !== 11000) throw e;
    });
  await tidy(shopId);
  return { saved: ops.length, refused: rows.length - ops.length };
}

/** Numbers of an earlier model go once every picture has new ones. */
async function tidy(shopId: Types.ObjectId) {
  if (!(await VisualEmbedding.exists({ shopId, model: { $ne: VISION.id } }))) return;
  const [all, done] = await Promise.all([pictures(shopId), VisualEmbedding.countDocuments({ shopId, model: VISION.id })]);
  if (done >= all.length) await VisualEmbedding.deleteMany({ shopId, model: { $ne: VISION.id } });
}

export async function retryPictures(ctx: WorkspaceContext) {
  await VisualEmbedding.deleteMany({ shopId: ctx.shop.id, model: VISION.id, status: "failed" });
}
/** Turning picture search off removes everything made for it. The pictures themselves stay. */
export async function forgetPictures(ctx: WorkspaceContext) {
  await VisualEmbedding.deleteMany({ shopId: ctx.shop.id });
}

// --- Searching ---------------------------------------------------------------------------------------

type Row = { productId: string; assetId: string; v: Int8Array; n: number };
const KEPT_SHOPS = 8;
/** Recent shops' numbers in this process, by shop. Checked against the database before each use. */
const kept = new Map<string, { stamp: string; rows: Row[] }>();
async function rowsOf(shopId: Types.ObjectId): Promise<Row[]> {
  const key = String(shopId);
  const mine = { shopId, model: VISION.id, status: "ready" as const };
  const [count, last] = await Promise.all([VisualEmbedding.countDocuments(mine), VisualEmbedding.findOne(mine).sort({ updatedAt: -1 }).select("updatedAt").lean()]);
  const stamp = `${count}:${last?.updatedAt.getTime() ?? 0}`;
  const hit = kept.get(key);
  kept.delete(key);
  if (hit?.stamp === stamp) {
    kept.set(key, hit);
    return hit.rows;
  }
  const docs = await VisualEmbedding.find(mine).select("productId assetId vector").limit(MAX_PICTURES).lean<{ productId: Types.ObjectId; assetId: Types.ObjectId; vector: Buffer | { buffer: Uint8Array } | null }[]>();
  const rows = docs.flatMap((d): Row[] => {
    if (!d.vector) return [];
    const b = "buffer" in d.vector && d.vector.buffer instanceof Uint8Array ? d.vector.buffer : (d.vector as Buffer);
    const v = Int8Array.from(b, (x) => (x << 24) >> 24);
    return v.length === VISION.size ? [{ productId: String(d.productId), assetId: String(d.assetId), v, n: norm(v) }] : [];
  });
  kept.set(key, { stamp, rows });
  if (kept.size > KEPT_SHOPS) kept.delete(kept.keys().next().value!);
  return rows;
}

export type VisualQuery = {
  /** The numbers of the photo (base64), or a product of this shop to look for others like it. */
  vector?: string;
  product?: string;
  category?: string;
  brand?: string;
  size?: string;
  sizeSystem?: string;
  colour?: string;
  minPaise?: number;
  maxPaise?: number;
  branch?: string;
  onlyInStock?: boolean;
};
export type VisualAnswer = { ok: true; hits: VisualHit[]; looked: number; branch: string; more: boolean } | { ok: false; code: "photo" | "product" | "unprepared"; message: string };
export const MAX_HITS = 24;
const STEP = 120;

export async function searchByPicture(ctx: WorkspaceContext, q: VisualQuery): Promise<VisualAnswer> {
  const shopId = ctx.shop.id;
  const rows = await rowsOf(shopId);
  let eyes: Int8Array[];
  if (q.product) {
    eyes = rows.filter((r) => r.productId === q.product).map((r) => r.v);
    if (!eyes.length) {
      const known = Types.ObjectId.isValid(q.product) && (await Product.exists({ _id: new Types.ObjectId(q.product), shopId }));
      return known ? { ok: false, code: "unprepared", message: "This product's pictures are not prepared yet." } : { ok: false, code: "product", message: "This product was not found." };
    }
  } else {
    const v = q.vector ? fromBase64(q.vector) : null;
    if (!v) return { ok: false, code: "photo", message: "This picture could not be read. Try another one." };
    eyes = [v];
  }

  // The best of a product's pictures counts.
  const best = new Map<string, { score: number; assetId: string }>();
  const lengths = eyes.map(norm);
  for (const r of rows) {
    if (r.productId === q.product) continue;
    for (let i = 0; i < eyes.length; i++) {
      const score = cosine(eyes[i], r.v, lengths[i], r.n);
      if (score >= FLOOR && score > (best.get(r.productId)?.score ?? 0)) best.set(r.productId, { score, assetId: r.assetId });
    }
  }
  const ranked = [...best].sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]));

  // Filters are checked nearest first, so that a filter never hides a nearer match behind a farther one.
  const found: { p: AvailableProduct; score: number; assetId: string }[] = [];
  let branch = "";
  for (let at = 0; (at < ranked.length || !branch) && found.length <= MAX_HITS; at += STEP) {
    const part = new Map(ranked.slice(at, at + STEP));
    const { items, branchLabel } = await findAvailable(ctx, { productIds: [...part.keys()], categoryId: q.category, brandId: q.brand, size: q.size, sizeSystem: q.sizeSystem, colour: q.colour, minPaise: q.minPaise, maxPaise: q.maxPaise, branchId: q.branch, onlyInStock: q.onlyInStock }, STEP);
    branch = branchLabel;
    found.push(...items.map((p) => ({ p, ...part.get(p.id)! })).sort((a, b) => b.score - a.score));
  }
  const shown = found.slice(0, MAX_HITS);
  const ids = shown.map((f) => new Types.ObjectId(f.p.id));
  const [images, skus] = await Promise.all([
    Product.find({ shopId, _id: { $in: ids } }).select("images.assetId images.url").lean(),
    ProductVariant.find({ shopId, productId: { $in: ids }, status: "active" }).select("productId sku").sort({ _id: 1 }).lean(),
  ]);
  const urlOf = new Map(images.flatMap((p) => (p.images ?? []).map((i) => [String(i.assetId), i.url])));
  const skuOf = new Map(skus.reverse().map((v) => [String(v.productId), v.sku]));
  return { ok: true, looked: rows.length, branch, more: found.length > MAX_HITS, hits: shown.map(({ p, score, assetId }) => hit(p, score, urlOf.get(assetId) ?? p.image, skuOf.get(p.id) ?? "")) };
}

function hit(p: AvailableProduct, score: number, image: string | null, sku: string): VisualHit {
  const [sizes, branches, colours] = [new Map<string, number>(), new Map<string, number>(), new Map<string, string>()];
  for (const l of p.lines) {
    sizes.set(l.size, (sizes.get(l.size) ?? 0) + l.available);
    colours.set(l.colour, l.hex);
    for (const b of l.branches) branches.set(b.name, (branches.get(b.name) ?? 0) + b.available);
  }
  return {
    id: p.id, name: p.name, article: p.article, brand: p.brand, category: p.category, image, sku, likeness: likeness(score),
    fromPaise: p.fromPaise, toPaise: p.toPaise, mrpPaise: p.mrpPaise, sizeSystem: p.sizeSystem, available: p.available, held: p.held,
    colours: [...colours].filter(([name]) => name).map(([name, hex]) => ({ name, hex })),
    sizes: [...sizes].map(([size, available]) => ({ size, available })),
    branches: [...branches].map(([name, available]) => ({ name, available })),
  };
}
