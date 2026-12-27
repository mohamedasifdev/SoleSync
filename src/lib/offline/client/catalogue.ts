import { cleanScan, lookupKeys, readQr, writtenForms } from "@/lib/barcodes/codes";
import type { Catalogue, CounterProduct } from "@/lib/sales/queries";
import type { MatchType, ScanItem, ScanResult } from "@/lib/scanning/contract";
import { readScan, type ScanAsk } from "@/lib/scanning/decide";
import type { OfflineProduct } from "../shared";
import { OPEN, type CounterDB } from "./db";

/**
 * Finding products in the counter's own copy: the same rules as the server's
 * counterCatalogue() and resolveScan(), over indexed local tables.
 */

const SHOWN = 24;
type Entry = { id: string; active: boolean; text: string; sizes: string[]; brandId: string; categoryIds: string[]; movedAt: number; variantIds: string[] };
type Light = { version: number; list: Entry[] };
const light = new WeakMap<CounterDB, Light>();

/** What searching needs, kept in memory, so a keystroke does not read every product. */
async function entries(db: CounterDB): Promise<Entry[]> {
  const version = (await db.read("catalogue"))?.version ?? 0;
  const have = light.get(db);
  if (have?.version === version) return have.list;
  const list: Entry[] = [];
  await db.products.each((p) => {
    const variants = p.variants.filter((v) => v.active);
    list.push({
      id: p.id, active: p.status === "active", text: `${p.searchText} ${[...new Set(p.variants.map((v) => v.colour))].join(" ")}`.toLowerCase(), sizes: [...new Set(p.variants.map((v) => v.size.toLowerCase()))],
      brandId: p.brandId, categoryIds: p.categoryIds, movedAt: p.movedAt, variantIds: variants.map((v) => v.id),
    });
  });
  list.sort((a, b) => b.movedAt - a.movedAt);
  light.set(db, { version, list });
  return list;
}

// --- Stock ------------------------------------------------------------------------------------

/** Pairs of the set-aside stock already promised: bills the server has not recorded, and sales being tried online. */
export async function reserved(db: CounterDB, exceptKey = ""): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const add = (id: string, n: number) => out.set(id, (out.get(id) ?? 0) + n);
  await db.sales.where("status").anyOf(OPEN).each((s) => s.payload.lines.forEach((l) => add(l.item.variantId, l.quantity)));
  await db.online.each((t) => t.requestKey !== exceptKey && t.lines.forEach((l) => add(l.variantId, l.quantity)));
  return out;
}
/** Pairs this counter may still sell without asking anyone. */
export async function available(db: CounterDB, variantIds: string[], exceptKey = ""): Promise<Map<string, number>> {
  const [rows, gone] = await Promise.all([db.stock.bulkGet(variantIds), reserved(db, exceptKey)]);
  return new Map(variantIds.map((id, i) => [id, Math.max(0, (rows[i]?.held ?? 0) - (gone.get(id) ?? 0))]));
}

// --- Products as the counter shows them ------------------------------------------------------------

async function shown(db: CounterDB, products: OfflineProduct[]): Promise<CounterProduct[]> {
  const stock = await available(db, products.flatMap((p) => p.variants.map((v) => v.id)));
  return products.map((p) => ({
    id: p.id, name: p.name, articleNumber: p.articleNumber, sizeSystem: p.sizeSystem, mrpPaise: p.mrpPaise, gstRate: p.gstRate, image: p.image,
    variants: p.variants.filter((v) => v.active).map((v) => ({ id: v.id, sku: v.sku, itemCode: v.itemCode, barcode: v.barcode, size: v.size, colour: v.colour, colourHex: v.colourHex, pricePaise: v.pricePaise, stock: stock.get(v.id) ?? 0, image: v.image })),
  }));
}
const load = async (db: CounterDB, ids: string[]) => (await db.products.bulkGet(ids)).filter((p): p is OfflineProduct => Boolean(p));

export async function localItems(db: CounterDB, variantIds: string[]): Promise<CounterProduct[]> {
  const keys = (await db.variants.bulkGet(variantIds)).filter((v) => v !== undefined);
  return shown(db, (await load(db, [...new Set(keys.map((k) => k.productId))])).filter((p) => p.status === "active"));
}

async function lookup(db: CounterDB, text: string) {
  const c = cleanScan(text);
  if (!c) return null;
  const qr = readQr(c);
  const rows = qr ? [] : (await db.codes.bulkGet(lookupKeys(c))).filter((r) => r && !r.retired && r.variantId);
  const ids = qr?.kind === "product" ? [qr.variantId] : rows.map((r) => r!.variantId!);
  const found = new Map([...(await db.variants.bulkGet(ids)), ...(await db.variants.where("barcode").equals(c).toArray()), ...(await db.variants.where("sku").equals(c.toUpperCase()).toArray())].filter((v) => v !== undefined).map((v) => [v.id, v]));
  if (found.size > 1) return null;
  const [one] = found.values();
  if (one) return { variantId: one.id, productId: one.productId, by: "code" as const };
  const byItem = /^\d{1,9}$/.test(c) ? await db.variants.where("itemCode").equals(Number(c)).first() : undefined;
  return byItem ? { variantId: byItem.id, productId: byItem.productId, by: "item" as const } : null;
}

export async function localCatalogue(db: CounterDB, params: { q?: string; brand?: string; category?: string }): Promise<Catalogue> {
  const list = (await entries(db)).filter((e) => e.active && (!params.brand || e.brandId === params.brand) && (!params.category || e.categoryIds.includes(params.category)));
  const q = (params.q ?? "").trim().slice(0, 60);
  if (!q && !params.brand && !params.category) {
    // Nothing asked for: what this counter can sell, most recently moved first.
    const picked: string[] = [];
    for (let i = 0; i < list.length && picked.length <= SHOWN; i += 100) {
      const part = list.slice(i, i + 100);
      const stock = await available(db, part.flatMap((e) => e.variantIds));
      picked.push(...part.filter((e) => e.variantIds.some((v) => (stock.get(v) ?? 0) > 0)).map((e) => e.id));
    }
    return { products: await shown(db, await load(db, picked.slice(0, SHOWN))), exact: null, more: picked.length > SHOWN };
  }
  if (!q) return { products: await shown(db, await load(db, list.slice(0, SHOWN).map((e) => e.id))), exact: null, more: list.length > SHOWN };

  const hit = await lookup(db, q);
  const words = q.toLowerCase().split(/\s+/).slice(0, 6);
  const extra = new Set(hit ? [hit.productId] : []);
  if (q.length > 2) for (const v of await db.variants.where("sku").startsWith(q.toUpperCase()).limit(100).toArray()) extra.add(v.productId);
  if (q.length > 3) for (const r of await db.codes.where("key").startsWith(q).limit(100).toArray()) extra.add(r.productId);
  const found = list.filter((e) => extra.has(e.id) || words.every((w) => e.text.includes(w) || e.sizes.includes(w)));
  const products = await shown(db, await load(db, found.slice(0, SHOWN).map((e) => e.id)));
  const exact = hit && products.some((p) => p.variants.some((v) => v.id === hit.variantId)) && (hit.by === "code" || products.length === 1) ? hit.variantId : null;
  return { products, exact, more: found.length > SHOWN };
}

// --- Scanning -------------------------------------------------------------------------------------------

export async function localScan(db: CounterDB, event: ScanAsk): Promise<ScanResult> {
  const scan = readScan(event);
  if (scan.refused) return scan.refused;
  let matchedBy: MatchType = "product_qr";
  let ids: string[] = [];
  if (scan.variantId) ids = (await db.variants.get(scan.variantId)) ? [scan.variantId] : [];
  else {
    const rows = await db.codes.bulkGet(scan.keys);
    const typed = await db.variants.where("barcode").anyOf(scan.keys.flatMap(writtenForms)).primaryKeys();
    const row = rows.find((r) => r !== undefined);
    if (row?.retired && !typed.length) return scan.retired();
    const mapped = !row || row.retired ? [] : row.variantId ? [row.variantId] : await db.variants.where("productId").equals(row.productId).primaryKeys();
    ids = [...new Set([...mapped, ...typed])];
    matchedBy = row?.kind === "internal" ? "internal_barcode" : "manufacturer_barcode";
    if (!ids.length) {
      ids = await db.variants.where("sku").equals(scan.code.toUpperCase()).primaryKeys();
      matchedBy = "sku";
    }
  }
  return scan.conclude(await scanItems(db, ids), ids.length, matchedBy);
}

async function scanItems(db: CounterDB, ids: string[]): Promise<ScanItem[]> {
  const keys = (await db.variants.bulkGet(ids)).filter((v) => v !== undefined);
  const products = (await load(db, [...new Set(keys.map((k) => k.productId))])).sort((a, b) => a.id.localeCompare(b.id));
  const stock = await available(db, ids);
  // Sizes are stored in the order they are shown.
  return products.flatMap((p) =>
    p.variants
      .filter((v) => ids.includes(v.id))
      .map((v): ScanItem => ({
        variantId: v.id, productId: p.id, productName: p.name, articleNumber: p.articleNumber, sku: v.sku, itemCode: v.itemCode, internalBarcode: v.internalBarcode, size: v.size, sizeSystem: p.sizeSystem, colour: v.colour, colourHex: v.colourHex,
        image: v.image ?? p.image, pricePaise: v.pricePaise, mrpPaise: p.mrpPaise, gstRate: p.gstRate, stock: stock.get(v.id) ?? 0, productStatus: p.status, variantStatus: v.active ? "active" : "inactive",
      })),
  );
}

export async function localCustomers(db: CounterDB, q: string) {
  const text = q.trim().toLowerCase();
  if (text.length < 2) return [];
  const digits = text.replace(/\D/g, "");
  return db.customers.filter((c) => c.name.toLowerCase().includes(text) || (digits.length >= 4 && c.mobile.includes(digits))).limit(8).toArray();
}
