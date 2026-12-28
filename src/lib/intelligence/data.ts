import "server-only";
import type { Types } from "mongoose";
import { normalizeKey } from "@/lib/inventory/constants";
import { zonedDayStart } from "@/lib/inventory/stock";
import { addDays, todayIn } from "@/lib/purchases/constants";
import { Branch } from "@/models/Branch";
import type { BranchFacts, RunCounts } from "@/models/Intelligence";
import { Inventory } from "@/models/Inventory";
import { OfflineOperation } from "@/models/Offline";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { GoodsReceipt } from "@/models/Purchasing";
import { Sale, SalesReturn } from "@/models/Sales";
import { Shop } from "@/models/Shop";
import { StockMovement } from "@/models/StockMovement";
import type { Cell, Dataset, ProductIn } from "./engine";
import { intelOf } from "./settings";

/**
 * One shop's records, cleaned for the forecast. What is counted and what is not:
 *
 *  - Pairs on recorded bills. An offline bill counts from the day it was made,
 *    once it has been recorded; one still waiting does not count at all.
 *  - A cancelled bill never was demand, and neither was the pair handed back
 *    in an exchange: the pair taken instead is on a bill of its own. Both are
 *    taken off the day of the bill, with the day it became known.
 *  - A pair returned for money was still asked for. It stays in the demand and
 *    lowers what has to be bought, as it goes back on the shelf.
 *  - Days on which a size had no stock are marked, so that "none sold" is not
 *    read as "none wanted". They come from the stock history.
 *  - Today is left out: it is not over.
 *
 * Only reads, and only this shop. No names of customers or staff are loaded.
 */

/** Two years, so that a year ago is there with weeks before it, and little more to read. */
export const MAX_HISTORY = 760;
const MAX_PRODUCTS = 5000;

export type Loaded = { data: Dataset; facts: Map<string, BranchFacts[]>; counts: RunCounts; from: string; to: string; cutoff: Date };
type Shopish = { id: Types.ObjectId };

export async function loadDataset(shop: Shopish): Promise<Loaded> {
  const shopId = shop.id;
  const cutoff = new Date();
  const doc = await Shop.findById(shopId).select("preferences.timezone intelligence").lean();
  const timeZone = doc?.preferences?.timezone || "Asia/Kolkata";
  const start = todayIn(timeZone, cutoff);
  const to = addDays(start, -1);
  const oldest = await Sale.findOne({ shopId }).sort({ date: 1 }).select("date").lean();
  const floor = addDays(start, -MAX_HISTORY);
  const from = oldest && oldest.date > floor ? (oldest.date < start ? oldest.date : to) : oldest ? floor : to;
  const days = Math.round((Date.parse(start) - Date.parse(from)) / 864e5);
  const dayNo = (date: string) => Math.round((Date.parse(date) - Date.parse(from)) / 864e5);

  type Key = { d: string; b: Types.ObjectId; v: Types.ObjectId };
  const [products, variants, branches, sold, undone, stocked, waiting, billCount, received] = await Promise.all([
    Product.find({ shopId, status: { $ne: "archived" } }).sort({ updatedAt: -1, _id: 1 }).limit(MAX_PRODUCTS).select("categoryId gender sizeSystem sellingPrice purchasePrice").lean(),
    ProductVariant.find({ shopId, status: "active" }).select("productId size sizeKey colour colourKey").lean(),
    Branch.find({ shopId }).select("_id").lean(),
    Sale.aggregate<{ _id: Key; q: number; off: number }>(
      [
        { $match: { shopId, date: { $gte: from, $lte: to }, createdAt: { $lte: cutoff } } },
        { $unwind: "$lines" },
        { $group: { _id: { d: "$date", b: "$branchId", v: "$lines.variantId" }, q: { $sum: "$lines.quantity" }, off: { $sum: { $cond: [{ $lt: ["$lines.totalPaise", { $multiply: ["$lines.listPricePaise", "$lines.quantity"] }] }, "$lines.quantity", 0] } } } },
        { $sort: { "_id.d": 1 } },
      ],
      { allowDiskUse: true },
    ),
    // The bill's own branch, not the one the goods came back to.
    SalesReturn.aggregate<{ _id: Key & { k: string }; q: number; n: number }>(
      [
        { $match: { shopId, kind: { $in: ["exchange", "cancellation"] }, saleDate: { $gte: from, $lte: to }, date: { $lte: to }, createdAt: { $lte: cutoff } } },
        { $lookup: { from: Sale.collection.name, localField: "saleId", foreignField: "_id", pipeline: [{ $project: { branchId: 1 } }], as: "sale" } },
        { $unwind: "$lines" },
        { $group: { _id: { d: "$saleDate", k: "$date", b: { $ifNull: [{ $first: "$sale.branchId" }, "$branchId"] }, v: "$lines.variantId" }, q: { $sum: "$lines.quantity" }, n: { $sum: 1 } } },
      ],
      { allowDiskUse: true },
    ),
    Inventory.find({ shopId }).select("branchId variantId quantity movementCount").lean(),
    OfflineOperation.countDocuments({ shopId, status: { $in: ["received", "review"] } }),
    Sale.countDocuments({ shopId, date: { $gte: from, $lte: to }, createdAt: { $lte: cutoff } }),
    GoodsReceipt.distinct("lines.productId", { shopId, status: "posted" }),
  ]);

  const byProduct = new Map<string, ProductIn>();
  const cells = new Map<string, Cell>();
  const home = new Map<string, string>();
  for (const p of products) {
    const category = p.categoryId ? String(p.categoryId) : "";
    byProduct.set(String(p._id), { id: String(p._id), category, curve: `${category}|${p.gender ?? ""}|${p.sizeSystem}`, price: p.sellingPrice ?? 0, variants: [], cells: [] });
  }
  for (const v of variants) {
    const p = byProduct.get(String(v.productId));
    if (!p) continue;
    home.set(String(v._id), p.id);
    p.variants.push({ id: String(v._id), size: v.sizeKey ?? normalizeKey(v.size), colour: v.colourKey ?? normalizeKey(v.colour) });
  }
  const cell = (variant: string, branch: string) => {
    const p = byProduct.get(home.get(variant) ?? "");
    if (!p) return null;
    const k = `${branch}|${variant}`;
    let c = cells.get(k);
    if (!c) {
      c = { variant, branch, sold: [], undone: [], first: null, out: [] };
      cells.set(k, c);
      p.cells.push(c);
    }
    return c;
  };
  for (const r of stocked) cell(String(r.variantId), String(r.branchId));

  let pairs = 0;
  let ignored = 0;
  for (const r of sold) {
    const c = cell(String(r._id.v), String(r._id.b));
    // Sold items that were archived or deleted since are not forecast.
    if (!c) {
      ignored += r.q;
      continue;
    }
    pairs += r.q;
    const day = dayNo(r._id.d);
    c.sold.push([day, r.q, r.off]);
    c.first = c.first === null ? day : Math.min(c.first, day);
  }
  let taken = 0;
  for (const r of undone) {
    const c = cell(String(r._id.v), String(r._id.b));
    if (!c) continue;
    taken += r.q;
    c.undone.push([dayNo(r._id.d), Math.max(0, dayNo(r._id.k)), r.q]);
  }

  await markStock(shopId, cells, from, days, timeZone);

  const list = [...byProduct.values()];
  const facts = new Map(list.map((p) => [p.id, factsOf(p, days, from)]));
  const events = intelOf(doc?.intelligence).events.map((e) => ({ name: e.name, from: dayNo(e.from), to: dayNo(e.to) }));
  const bought = new Set(received.map(String));
  return {
    data: { days, start, products: list, branches: branches.map((b) => String(b._id)), events },
    facts,
    from,
    to,
    cutoff,
    counts: {
      bills: billCount,
      pairs,
      undone: taken,
      products: list.length,
      withSales: list.filter((p) => p.cells.some((c) => c.sold.length)).length,
      cells: cells.size,
      days,
      ignored,
      waitingBills: waiting,
      noCategory: products.filter((p) => !p.categoryId).length,
      noCost: products.filter((p) => !p.purchasePrice && !bought.has(String(p._id))).length,
      noSupplier: products.filter((p) => !bought.has(String(p._id))).length,
    },
  };
}

/** Reads the stock history once, oldest first, and notes for every size and branch when it had none. */
async function markStock(shopId: Types.ObjectId, cells: Map<string, Cell>, from: string, days: number, timeZone: string) {
  const starts = Array.from({ length: days + 1 }, (_, i) => zonedDayStart(addDays(from, i), timeZone).getTime());
  const dayAt = (t: number) => {
    let [lo, hi] = [0, days];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const before = await StockMovement.aggregate<{ _id: { b: Types.ObjectId; v: Types.ObjectId }; after: number }>(
    [{ $match: { shopId, createdAt: { $lt: new Date(starts[0]) } } }, { $sort: { createdAt: 1, _id: 1 } }, { $group: { _id: { b: "$branchId", v: "$variantId" }, after: { $last: "$quantityAfter" } } }],
    { allowDiskUse: true },
  );
  /** Day from which it has had none, while that lasts. */
  const empty = new Map<string, number>();
  for (const r of before) {
    const k = `${r._id.b}|${r._id.v}`;
    const c = cells.get(k);
    if (!c) continue;
    c.first = 0;
    if (r.after <= 0) empty.set(k, 0);
  }
  const rows = StockMovement.find({ shopId, createdAt: { $gte: new Date(starts[0]), $lt: new Date(starts[days]) } }).sort({ createdAt: 1, _id: 1 }).select("branchId variantId quantityBefore quantityAfter createdAt").lean().cursor({ batchSize: 2000 });
  for await (const m of rows) {
    const k = `${m.branchId}|${m.variantId}`;
    const c = cells.get(k);
    if (!c) continue;
    const day = dayAt(m.createdAt.getTime());
    const has = m.quantityAfter > 0 || m.quantityBefore > 0;
    if (has) c.first = c.first === null ? day : Math.min(c.first, day);
    if (m.quantityAfter > 0) {
      const since = empty.get(k);
      if (since !== undefined && since < day) c.out.push([since, day]);
      empty.delete(k);
    } else if (!empty.has(k)) empty.set(k, day + 1);
  }
  for (const [k, since] of empty) if (since < days && cells.get(k)!.first !== null) cells.get(k)!.out.push([since, days]);
}

/** Dates and sums each branch contributes to its product. Undone pairs are left out. */
function factsOf(p: ProductIn, days: number, from: string): BranchFacts[] {
  const by = new Map<string, Cell[]>();
  for (const c of p.cells) by.set(c.branch, [...(by.get(c.branch) ?? []), c]);
  return [...by].flatMap(([b, list]) => {
    const net = new Map<number, number>();
    let [disc, recent] = [0, 0];
    let first: number | null = null;
    for (const c of list) {
      if (c.first !== null) first = first === null ? c.first : Math.min(first, c.first);
      for (const [d, q, off] of c.sold) {
        net.set(d, (net.get(d) ?? 0) + q);
        if (d >= days - 91) {
          disc += off;
          recent += q;
        }
      }
      for (const [d, , q] of c.undone) net.set(d, (net.get(d) ?? 0) - q);
    }
    if (first === null) return [];
    let last: number | null = null;
    const total = (a: number, z: number) => {
      let n = 0;
      for (const [d, q] of net) if (d >= a && d < z) n += q;
      return n;
    };
    for (const [d, q] of net) if (q > 0) last = last === null ? d : Math.max(last, d);
    return [{ b, last: last === null ? null : addDays(from, last), first: addDays(from, first), s28: total(days - 28, days), s91: total(days - 91, days), s365: total(days - 365, days), ly: total(days - 364, days - 364 + 28), disc: recent ? Math.round((disc / recent) * 100) / 100 : 0 }];
  });
}
