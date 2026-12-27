import "server-only";
import type { PipelineStage, Types } from "mongoose";
import { Product } from "@/models/Product";
import { Sale, SalesReturn } from "@/models/Sales";

/**
 * The one place where bills and returns are added up. The dashboard, the daily
 * summary and every report use it, so the same period always gives the same
 * figures.
 *
 *   gross         goods at the price charged, before discounts
 *   billed        what customers were charged: after discounts, with GST and rounding
 *   refund        value given back: returns, exchanges and cancelled bills
 *   net sales     billed less refund
 *   revenue       net sales without GST and rounding
 *   cost of goods the cost kept on each bill line when it was billed, less the
 *                 cost of goods that went back into stock. Goods that cannot be
 *                 sold again stay a cost.
 *   gross profit  revenue less cost of goods, only for lines whose cost is known
 *
 * A cancelled bill counts in full on the day it was made and is taken off in
 * full on the day it was cancelled. An exchange is a return and a new bill, so
 * neither is counted twice. Everything is worked out from bill lines, whose
 * shares add up to the bill to the last paisa.
 */

export type SalesScope = {
  shopId: Types.ObjectId;
  branchIds: Types.ObjectId[];
  from: string;
  to: string;
  /** Only these products; null for all. */
  products?: Types.ObjectId[] | null;
  /** Extra conditions on the bill (cashier, customer) and on its lines (size, colour). */
  bill?: Record<string, unknown>;
  line?: Record<string, unknown>;
};

export type Dimension = "all" | "date" | "hour" | "product" | "category" | "brand" | "size" | "colour" | "variant" | "branch" | "cashier" | "customer";

type Sold = {
  bills: number;
  cancelledBills: number;
  pairs: number;
  cancelledPairs: number;
  gross: number;
  discount: number;
  billed: number;
  cancelledBilled: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  knownPairs: number;
  productCostPairs: number;
  knownTaxable: number;
  cost: number;
};
type Back = {
  returns: number;
  exchanges: number;
  cancellations: number;
  backPairs: number;
  exchangedPairs: number;
  cancelBackPairs: number;
  refund: number;
  exchangeRefund: number;
  cancelRefund: number;
  backTaxable: number;
  backCgst: number;
  backSgst: number;
  backIgst: number;
  backKnownTaxable: number;
  backCost: number;
  /** Cost of goods that came back but cannot be sold again. */
  lostCost: number;
};
export type Tally = { key: string; label: string; sub: string } & Sold & Back;

const NO_SALES: Sold = { bills: 0, cancelledBills: 0, pairs: 0, cancelledPairs: 0, gross: 0, discount: 0, billed: 0, cancelledBilled: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, knownPairs: 0, productCostPairs: 0, knownTaxable: 0, cost: 0 };
const NO_RETURNS: Back = { returns: 0, exchanges: 0, cancellations: 0, backPairs: 0, exchangedPairs: 0, cancelBackPairs: 0, refund: 0, exchangeRefund: 0, cancelRefund: 0, backTaxable: 0, backCgst: 0, backSgst: 0, backIgst: 0, backKnownTaxable: 0, backCost: 0, lostCost: 0 };

export const emptyTally = (key = "", label = "", sub = ""): Tally => ({ key, label, sub, ...NO_SALES, ...NO_RETURNS });

/** Figures worked out from a tally. */
export const netPaise = (t: Tally) => t.billed - t.refund;
export const revenuePaise = (t: Tally) => t.taxable - t.backTaxable;
export const gstPaise = (t: Tally) => t.cgst + t.sgst + t.igst - t.backCgst - t.backSgst - t.backIgst;
export const liveBilled = (t: Tally) => t.billed - t.cancelledBilled;
/** Pairs on bills that were not cancelled. */
export const pairsSold = (t: Tally) => t.pairs - t.cancelledPairs;
/** Pairs customers brought back, leaving out cancelled bills. */
export const pairsReturned = (t: Tally) => t.backPairs - t.cancelBackPairs;
export const cogsPaise = (t: Tally) => t.cost - t.backCost;
export const knownRevenuePaise = (t: Tally) => t.knownTaxable - t.backKnownTaxable;
/** Whether a profit can be worked out: some cost is known, or nothing was sold or returned at all. */
export const costKnown = (t: Tally) => t.knownPairs > 0 || t.backKnownTaxable > 0 || (t.pairs === 0 && t.backPairs === 0);
/** null when goods were sold but none of them has a known cost. */
export const grossProfitPaise = (t: Tally) => (costKnown(t) ? knownRevenuePaise(t) - cogsPaise(t) : null);

/** Adds tallies up, for steps of several days or a total row. Bills are only counted right where the parts do not share bills. */
export function addTallies(rows: Tally[], key = "", label = "", sub = ""): Tally {
  const out = emptyTally(key, label, sub);
  for (const r of rows) for (const k of Object.keys({ ...NO_SALES, ...NO_RETURNS }) as (keyof (Sold & Back))[]) out[k] += r[k];
  return out;
}

const product = (field: "categoryId" | "brandId"): PipelineStage.FacetPipelineStage[] => [
  { $lookup: { from: Product.collection.name, localField: "lines.productId", foreignField: "_id", as: "product", pipeline: [{ $project: { [field]: 1 } }] } },
];

/** Returns name the person who took the goods back; sales figures go by who made the bill. */
const billedBy: PipelineStage.FacetPipelineStage[] = [
  { $lookup: { from: Sale.collection.name, localField: "saleId", foreignField: "_id", as: "bill", pipeline: [{ $project: { cashierId: 1, cashierName: 1 } }] } },
];

type Def = { id: unknown; backId?: unknown; label: unknown; backLabel?: unknown; sub?: unknown; before?: PipelineStage.FacetPipelineStage[]; backBefore?: PipelineStage.FacetPipelineStage[] };

function definition(d: Dimension, timeZone: string): Def {
  switch (d) {
    case "all":
      return { id: "all", label: "" };
    case "date":
      return { id: "$date", label: "$date" };
    case "hour": {
      const hour = { $dateToString: { date: { $ifNull: ["$offline.soldAt", "$createdAt"] }, format: "%H", timezone: timeZone } };
      return { id: hour, label: hour };
    }
    case "product":
      return { id: { $toString: "$lines.productId" }, label: "$lines.productName", sub: "$lines.articleNumber" };
    case "variant":
      return { id: { $toString: "$lines.variantId" }, label: "$lines.productName", sub: { $concat: ["$lines.articleNumber", ", ", "$lines.colour", ", size ", "$lines.size"] } };
    case "category":
    case "brand": {
      const field = d === "category" ? "categoryId" : "brandId";
      return { id: { $ifNull: [{ $toString: { $first: `$product.${field}` } }, ""] }, label: "", before: product(field), backBefore: product(field) };
    }
    case "size":
      return { id: { $concat: ["$lines.sizeSystem", "|", "$lines.size"] }, label: "$lines.size", sub: "$lines.sizeSystem" };
    case "colour":
      return { id: { $toLower: "$lines.colour" }, label: "$lines.colour", sub: "$lines.colourHex" };
    case "branch":
      return { id: { $toString: "$branchId" }, label: "$branchName" };
    case "cashier":
      return { id: { $toString: "$cashierId" }, label: "$cashierName", backId: { $toString: { $first: "$bill.cashierId" } }, backLabel: { $first: "$bill.cashierName" }, backBefore: billedBy };
    case "customer":
      return { id: { $ifNull: [{ $toString: "$customerId" }, ""] }, label: { $ifNull: ["$customer.name", "Walk-in customers"] }, backLabel: "$customerName" };
  }
}

const when = (cond: unknown, value: unknown) => ({ $sum: { $cond: [cond, value, 0] } });

/** Adds bills and returns up by one dimension. Rows come in no particular order. */
export async function tally(scope: SalesScope, dimension: Dimension = "all", timeZone = "Asia/Kolkata"): Promise<Tally[]> {
  const def = definition(dimension, timeZone);
  const base = { shopId: scope.shopId, branchId: { $in: scope.branchIds }, date: { $gte: scope.from, $lte: scope.to } };
  const lines: Record<string, unknown> = { ...(scope.products ? { "lines.productId": { $in: scope.products } } : {}), ...scope.line };
  const narrowed = Object.keys(lines).length > 0;
  const { cashierId, ...shared } = scope.bill ?? {};
  const cancelled = { $eq: ["$status", "cancelled"] };
  const known = { $ne: ["$lines.costSource", "none"] };
  const cost = { $multiply: ["$lines.costPaise", "$lines.quantity"] };
  const kind = (k: string) => ({ $eq: ["$kind", k] });

  const [sold, back] = await Promise.all([
    Sale.aggregate<Sold & { _id: string; label: string; sub: string }>(
      [
        { $match: { ...base, ...scope.bill, ...lines } },
        { $unwind: "$lines" },
        ...(narrowed ? [{ $match: lines }] : []),
        ...(def.before ?? []),
        {
          $group: {
            _id: { k: def.id, doc: "$_id" },
            label: { $last: def.label },
            sub: { $last: def.sub ?? "" },
            at: { $last: "$createdAt" },
            cancelled: { $first: cancelled },
            pairs: { $sum: "$lines.quantity" },
            gross: { $sum: "$lines.grossPaise" },
            discount: { $sum: { $add: ["$lines.discountPaise", "$lines.billDiscountPaise"] } },
            billed: { $sum: "$lines.payablePaise" },
            taxable: { $sum: "$lines.taxablePaise" },
            cgst: { $sum: "$lines.cgstPaise" },
            sgst: { $sum: "$lines.sgstPaise" },
            igst: { $sum: "$lines.igstPaise" },
            knownPairs: when(known, "$lines.quantity"),
            productCostPairs: when({ $eq: ["$lines.costSource", "product"] }, "$lines.quantity"),
            knownTaxable: when(known, "$lines.taxablePaise"),
            cost: when(known, cost),
          },
        },
        {
          $group: {
            _id: "$_id.k",
            // The name on the newest bill.
            newest: { $top: { sortBy: { at: -1 }, output: ["$label", "$sub"] } },
            all: { $sum: 1 },
            cancelledBills: when("$cancelled", 1),
            cancelledPairs: when("$cancelled", "$pairs"),
            cancelledBilled: when("$cancelled", "$billed"),
            ...Object.fromEntries(["pairs", "gross", "discount", "billed", "taxable", "cgst", "sgst", "igst", "knownPairs", "productCostPairs", "knownTaxable", "cost"].map((k) => [k, { $sum: `$${k}` }])),
          },
        },
        { $set: { bills: { $subtract: ["$all", "$cancelledBills"] }, label: { $arrayElemAt: ["$newest", 0] }, sub: { $arrayElemAt: ["$newest", 1] } } },
      ],
      { allowDiskUse: true },
    ),
    SalesReturn.aggregate<Back & { _id: string; label: string; sub: string }>(
      [
        { $match: { ...base, ...shared, ...lines } },
        ...(cashierId && dimension !== "cashier" ? billedBy : []),
        ...(def.backBefore === billedBy ? billedBy : []),
        ...(cashierId ? [{ $match: { "bill.cashierId": cashierId } }] : []),
        { $unwind: "$lines" },
        ...(narrowed ? [{ $match: lines }] : []),
        ...(def.backBefore && def.backBefore !== billedBy ? def.backBefore : []),
        {
          $group: {
            _id: { k: def.backId ?? def.id, doc: "$_id" },
            label: { $last: def.backLabel ?? def.label },
            sub: { $last: def.sub ?? "" },
            kind: { $first: "$kind" },
            pairs: { $sum: "$lines.quantity" },
            refund: { $sum: "$lines.refundPaise" },
            taxable: { $sum: "$lines.taxablePaise" },
            cgst: { $sum: "$lines.cgstPaise" },
            sgst: { $sum: "$lines.sgstPaise" },
            igst: { $sum: "$lines.igstPaise" },
            knownTaxable: when(known, "$lines.taxablePaise"),
            cost: when({ $and: [known, "$lines.restocked"] }, cost),
            lost: when({ $and: [known, { $not: ["$lines.restocked"] }] }, cost),
          },
        },
        {
          $group: {
            _id: "$_id.k",
            label: { $last: "$label" },
            sub: { $last: "$sub" },
            returns: when(kind("return"), 1),
            exchanges: when(kind("exchange"), 1),
            cancellations: when(kind("cancellation"), 1),
            backPairs: { $sum: "$pairs" },
            exchangedPairs: when(kind("exchange"), "$pairs"),
            cancelBackPairs: when(kind("cancellation"), "$pairs"),
            refund: { $sum: "$refund" },
            exchangeRefund: when(kind("exchange"), "$refund"),
            cancelRefund: when(kind("cancellation"), "$refund"),
            backTaxable: { $sum: "$taxable" },
            backCgst: { $sum: "$cgst" },
            backSgst: { $sum: "$sgst" },
            backIgst: { $sum: "$igst" },
            backKnownTaxable: { $sum: "$knownTaxable" },
            backCost: { $sum: "$cost" },
            lostCost: { $sum: "$lost" },
          },
        },
      ],
      { allowDiskUse: true },
    ),
  ]);

  const out = new Map<string, Tally>();
  for (const s of sold) {
    const t = emptyTally(s._id, s.label ?? "", s.sub ?? "");
    for (const k of Object.keys(NO_SALES) as (keyof Sold)[]) t[k] = s[k];
    out.set(s._id, t);
  }
  for (const b of back) {
    const key = b._id ?? "";
    const t = out.get(key) ?? emptyTally(key, b.label ?? "", b.sub ?? "");
    for (const k of Object.keys(NO_RETURNS) as (keyof Back)[]) t[k] = b[k];
    out.set(key, t);
  }
  return [...out.values()];
}

/** Everything in the scope as one tally. */
export const tallyAll = async (scope: SalesScope) => (await tally(scope))[0] ?? emptyTally("all");
