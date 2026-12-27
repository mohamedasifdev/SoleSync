import { productImageUrl } from "@/lib/inventory/images";
import type { CatalogueAnswer, OfflineProduct, RegisterAnswer, StockAnswer, WorkspaceAnswer } from "../shared";
import { openGrant, openStamp, setClock } from "./access";
import { ask, type Answer, type Failure } from "./api";
import { reserved } from "./catalogue";
import { counterIndex, installationId, pictureCache, scopeKey, type CounterDB, type Meta } from "./db";

/**
 * Filling the counter. Products come page by page, each saved with the place
 * reached, so a dropped connection goes on where it stopped. New prices and
 * tax rules take effect together, once everything they came with is here.
 */

export type Stage = "device" | "products" | "stock" | "settings" | "files" | "ready";
export const STAGES: { key: Stage; label: string }[] = [
  { key: "device", label: "Preparing offline workspace" },
  { key: "products", label: "Downloading products and barcodes" },
  { key: "stock", label: "Downloading inventory" },
  { key: "settings", label: "Downloading billing settings" },
  { key: "files", label: "Preparing scanner, fonts and pictures" },
  { key: "ready", label: "Offline mode ready" },
];
export type Report = (stage: Stage, done?: number, total?: number) => void;
export type Outcome = { ok: true } | Failure;
/** After this, products are downloaded from the start again, in case anything was ever missed. */
const FULL_EVERY = 24 * 3_600_000;
const RESUME_WITHIN = 3_600_000;

if (typeof performance !== "undefined" && performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(2_000);

const REFUSALS = ["off", "revoked", "unknown_device", "branch", "forbidden", "not_found"];
/** The server's word on this counter is remembered, so it also holds without a connection. */
async function refused(db: CounterDB, f: Failure): Promise<Failure> {
  if (REFUSALS.includes(f.code)) await db.write("block", { code: f.code, message: f.message });
  return f;
}

/** Makes this browser a counter, or finds the one it is. */
export async function register(db: CounterDB, name: string): Promise<Outcome> {
  const from = Date.now();
  const r = await ask<RegisterAnswer>(db.scope.slug, "device", { installationId: await installationId(), branchId: db.scope.branchId, name });
  if (!r.ok) return refused(db, r);
  await setClock(db, r.data.now, from);
  const known = await db.read("counter");
  await db.transaction("rw", db.meta, async () => {
    // Another counter than before: its set-aside pairs are its own.
    if (known && known.id !== r.data.device.id) await db.write("stock", { seq: 0, since: 0, at: 0, full: true });
    await db.write("counter", { ...r.data.device, publicKey: r.data.publicKey });
    await db.write("sequence", Math.max((await db.read("sequence")) ?? 0, r.data.device.lastSequence));
    await db.write("block", null);
  });
  if (r.data.device.status === "pending") return { ok: false, code: "pending", message: "Waiting for the owner to approve this counter." };
  return { ok: true };
}

async function saveProducts(db: CounterDB, products: OfflineProduct[]) {
  const ids = products.map((p) => p.id);
  await db.variants.where("productId").anyOf(ids).delete();
  await db.codes.where("productId").anyOf(ids).delete();
  await db.products.bulkPut(products);
  await db.variants.bulkPut(products.flatMap((p) => p.variants.map((v) => ({ id: v.id, productId: p.id, sku: v.sku, itemCode: v.itemCode, barcode: v.barcode }))));
  await db.codes.bulkPut(products.flatMap((p) => p.codes.map((c) => ({ key: c.key, productId: p.id, variantId: c.variantId, kind: c.kind, retired: c.retired }))));
}

/** Fresh authorization, rules and products. `full` starts the products from nothing. */
export async function refreshWorkspace(db: CounterDB, o: { full?: boolean; report?: Report } = {}): Promise<Outcome> {
  const counter = await db.read("counter");
  if (!counter) return { ok: false, code: "unknown_device", message: "Prepare this counter first." };
  const have = await db.read("catalogue");
  const full = o.full || !have || Date.now() - have.fullAt > FULL_EVERY;
  let p = await db.read("progress");
  if (!p || p.full !== full || Date.now() - p.startedAt > RESUME_WITHIN) {
    const from = Date.now();
    const r = await ask<WorkspaceAnswer>(db.scope.slug, "workspace", { deviceId: counter.id });
    if (!r.ok) return refused(db, r);
    await setClock(db, r.data.now, from);
    p = { full, since: full ? 0 : have!.at, after: "", done: 0, total: 0, startedAt: Date.now(), answer: r.data };
    await db.write("progress", p);
  }
  o.report?.("products", p.done, p.total);
  let ids: string[] | undefined;
  for (;;) {
    const page: Answer<CatalogueAnswer> = await ask<CatalogueAnswer>(db.scope.slug, "catalogue", { deviceId: counter.id, since: p.since, after: p.after }, 60_000);
    if (!page.ok) return refused(db, page);
    const { products, next, total }: CatalogueAnswer = page.data;
    p = { ...p, after: next ?? p.after, done: p.done + products.length, total: Math.max(total, p.done + products.length) };
    const now = p;
    if (products.length || next) {
      await db.transaction("rw", [db.products, db.variants, db.codes, db.meta], async () => {
        await saveProducts(db, products);
        await db.write("progress", now);
        const c = await db.read("catalogue");
        if (c && products.length) await db.write("catalogue", { ...c, version: c.version + 1 });
      });
    }
    o.report?.("products", p.done, p.total);
    if (!next) {
      ids = page.data.ids;
      break;
    }
  }

  const { grant: grantToken, stamp: stampToken, customers, sales, brands, categories, ...workspace } = p.answer;
  const grant = await openGrant(grantToken, counter.publicKey);
  const stamp = openStamp(stampToken);
  if (!grant || grant.device !== counter.id || stamp.device !== counter.id) return { ok: false, code: "invalid", message: "The server's authorization could not be verified. Prepare this counter again." };
  const old = await db.read("rules");
  const logo = workspace.shop.logoUrl ? workspace.shop.logoUrl === old?.workspace.shop.logoUrl && old.logo ? old.logo : await asDataUrl(workspace.shop.logoUrl) : null;
  if (ids) {
    const listed = new Set(ids);
    const have2 = new Set(await db.products.toCollection().primaryKeys());
    // A product added while pages were coming in may be missing; the next refresh brings it. Many missing means something went wrong.
    const missing = ids.filter((id) => !have2.has(id)).length;
    if (missing > 5 + ids.length / 50) {
      await db.meta.delete("progress");
      return { ok: false, code: "incomplete", message: "Some products did not arrive. Try again." };
    }
    const gone = [...have2].filter((id) => !listed.has(id));
    await db.transaction("rw", [db.products, db.variants, db.codes], async () => {
      await db.products.bulkDelete(gone);
      await db.variants.where("productId").anyOf(gone).delete();
      await db.codes.where("productId").anyOf(gone).delete();
    });
  }
  const done = p;
  await db.transaction("rw", [db.meta, db.customers, db.serverSales, db.brands, db.categories], async () => {
    await Promise.all([db.customers.clear(), db.serverSales.clear(), db.brands.clear(), db.categories.clear()]);
    await Promise.all([db.customers.bulkPut(customers), db.brands.bulkPut(brands), db.categories.bulkPut(categories), db.serverSales.bulkPut(sales.map((sale) => ({ id: sale._id, at: Date.parse(sale.createdAt), sale })))]);
    const c = await db.read("catalogue");
    await db.write("rules", { grantToken, stampToken, grant, stamp, workspace, logo });
    await db.write("catalogue", { at: stamp.at, fullAt: full ? done.startedAt : have!.fullAt, version: (c?.version ?? 0) + 1 });
    await db.write("block", null);
    await db.meta.delete("progress");
  });
  const index = counterIndex().counters;
  const entry = await index.get(scopeKey(db.scope));
  await index.put({ ...db.scope, key: scopeKey(db.scope), shopName: workspace.shop.name, branchName: workspace.branch.name, userName: workspace.user.name, role: workspace.user.role, ready: entry?.ready ?? false, loggedOut: entry?.loggedOut ?? false, at: Date.now() });
  return { ok: true };
}

/**
 * Today's stock and this counter's set-aside pairs. Giving pairs back happens
 * here first and on the server second, so a lost answer can only make the
 * counter believe it has fewer (docs/offline.md).
 */
export async function refreshStock(db: CounterDB, o: { full?: boolean } = {}): Promise<Outcome> {
  const counter = await db.read("counter");
  if (!counter) return { ok: false, code: "unknown_device", message: "Prepare this counter first." };
  const have = (await db.read("stock")) ?? { seq: 0, since: 0, at: 0, full: true };
  const asked = Date.now();
  // Sales tried online that finished before this question are in the answer.
  const settled = (await db.online.toArray()).filter((t) => (t.doneAt ? t.doneAt < asked : asked - t.at > 600_000)).map((t) => t.requestKey);
  const unsynced = Object.fromEntries(await reserved(db));
  const r = await ask<StockAnswer>(db.scope.slug, "stock", { deviceId: counter.id, since: have.since, seq: have.seq, full: Boolean(o.full || have.full), unsynced }, 60_000);
  if (!r.ok) return refused(db, r);
  const a = r.data;
  const giving = await db.transaction("rw", [db.stock, db.meta, db.sales, db.online], async () => {
    if (a.full) await db.stock.clear();
    await db.stock.bulkPut(a.rows);
    await db.online.bulkDelete(settled);
    const gone = await reserved(db);
    const list: { variantId: string; pairs: number }[] = [];
    for (const e of a.excess) {
      const row = await db.stock.get(e.variantId);
      const pairs = Math.min(e.pairs, (row?.held ?? 0) - (gone.get(e.variantId) ?? 0));
      if (!row || pairs <= 0) continue;
      await db.stock.put({ ...row, held: row.held - pairs });
      list.push({ variantId: e.variantId, pairs });
    }
    // Until the server confirms, assume it did not hear: the next refresh then starts from its figures.
    await db.write("stock", { seq: a.seq, since: a.now, at: Date.now(), full: list.length > 0 });
    return list;
  });
  if (giving.length) {
    const back = await ask<{ ok: boolean; seq: number }>(db.scope.slug, "release", { deviceId: counter.id, seq: a.seq, list: giving });
    if (back.ok && back.data.ok) await db.write("stock", { seq: back.data.seq, since: a.now, at: Date.now(), full: false });
  }
  return { ok: true };
}

// --- Files ---------------------------------------------------------------------------------------------

async function asDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const blob = await res.blob();
    if (!res.ok || !blob.type.startsWith("image/") || blob.size > 1_000_000) return null;
    return await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

const RECEIPT_FONTS = ["PlusJakartaSans-Regular", "PlusJakartaSans-Bold", "NotoSansTamil-Regular", "NotoSansTamil-Bold"].map((f) => `/fonts/${f}.woff2`);
const PICTURES = 1_500;
export const buildId = process.env.SOLESYNC_BUILD ?? "dev";

/** Has the service worker store this page's files, the offline screen's, and whatever either loads on demand. True when all are stored. */
export async function keepFiles(worker: ServiceWorker) {
  const used = performance.getEntriesByType("resource").map((e) => new URL(e.name)).filter((u) => u.origin === location.origin && u.pathname.startsWith("/_next/static/")).map((u) => u.pathname + u.search);
  const { port1, port2 } = new MessageChannel();
  const kept = new Promise<boolean>((done) => {
    port1.onmessage = (e) => done(Boolean(e.data?.ok));
    setTimeout(() => done(false), 60_000);
  });
  worker.postMessage({ type: "KEEP", urls: [...new Set([...used, ...RECEIPT_FONTS])] }, [port2]);
  const ok = await kept;
  port1.close();
  return ok;
}

/** Everything the app itself needs without a connection. Failing here costs comfort, not billing. */
export async function warmFiles(db: CounterDB, report?: Report): Promise<void> {
  const worker = typeof navigator !== "undefined" && "serviceWorker" in navigator && process.env.NODE_ENV === "production" ? await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 10_000))]) : null;
  let camera = false;
  try {
    const [, detector] = await Promise.all([import("@/components/scanner/Camera"), import("@/components/scanner/detector")]);
    await detector.warmReader();
  } catch {}
  if (worker?.active) {
    camera = await keepFiles(worker.active);
  }
  const { pictures, missing } = await savePictures(db, report);
  await db.write("assets", { build: buildId, camera, pictures, missing });
}

/** One small picture per product, enough for every place the counter shows one. */
async function savePictures(db: CounterDB, report?: Report) {
  if (typeof caches === "undefined") return { pictures: 0, missing: 0 };
  const urls: string[] = [];
  await db.products.each((p) => {
    if (p.status !== "active") return;
    for (const u of [p.image, ...p.variants.map((v) => v.image)]) if (u?.startsWith("https://res.cloudinary.com/")) urls.push(productImageUrl(u, 112)!);
  });
  const wanted = [...new Set(urls)].slice(0, PICTURES);
  const cache = await caches.open(pictureCache(db.scope.shopId));
  const have = new Set((await cache.keys()).map((r) => r.url));
  for (const old of have) if (!wanted.includes(old)) await cache.delete(old);
  const todo = wanted.filter((u) => !have.has(u));
  let missing = 0;
  let done = wanted.length - todo.length;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let u = todo.pop(); u; u = todo.pop()) {
        try {
          const res = await fetch(u, { headers: { Accept: "image/avif,image/webp,image/*" }, signal: AbortSignal.timeout(15_000) });
          if (!res.ok) throw new Error();
          await cache.put(u, res);
        } catch {
          missing++;
        }
        report?.("files", ++done, wanted.length);
      }
    }),
  );
  return { pictures: wanted.length - missing, missing };
}

/** The whole preparation, safe to run again after any interruption. */
export async function prepare(db: CounterDB, name: string, report: Report): Promise<Outcome> {
  report("device");
  await navigator.storage?.persist?.().catch(() => false);
  const r = await register(db, name);
  if (!r.ok) return r;
  report("products");
  const w = await refreshWorkspace(db, { full: true, report });
  if (!w.ok) return w;
  report("stock");
  const s = await refreshStock(db, { full: true });
  if (!s.ok) return s;
  report("settings");
  const problem = await notComplete(db);
  if (problem) return { ok: false, code: "incomplete", message: problem };
  report("files");
  await warmFiles(db, report).catch(() => undefined);
  await db.write("readyAt", Date.now());
  await counterIndex().counters.update(scopeKey(db.scope), { ready: true, loggedOut: false });
  await db.note("prepared");
  report("ready");
  return { ok: true };
}

/** What is still missing before anything may be sold here, or null. */
export async function notComplete(db: CounterDB): Promise<string | null> {
  const [rules, stock, products, pin] = await Promise.all([db.read("rules"), db.read("stock"), db.products.count(), db.read("pin")] as [Promise<Meta["rules"] | undefined>, Promise<Meta["stock"] | undefined>, Promise<number>, Promise<Meta["pin"] | undefined>]);
  if (!rules) return "Billing settings did not arrive. Try again.";
  if (!stock?.at) return "Stock did not arrive. Try again.";
  if (!products) return "There are no products to sell yet. Add products first.";
  if (!pin) return "Choose a PIN first.";
  return null;
}
