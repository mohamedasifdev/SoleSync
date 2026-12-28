/**
 * MADE-UP shop with 300 days of bills, for testing Retail Intelligence. The
 * figures are drawn at random with fixed seeds and known pairs a day; they are
 * no real shop and prove nothing about one. Bills are written straight into the
 * throwaway database, because billing thousands of them one by one takes long.
 */
import { randomBytes } from "node:crypto";
import { random, SIZES } from "./demand.mjs";
import { openShop } from "./shop.mjs";

const CURVE = [0.1, 0.22, 0.32, 0.24, 0.12];
export const DAYS = 300;
const zone = "Asia/Kolkata";
const dateIn = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
export const today = dateIn(Date.now());
export const dayBack = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
const noon = (date) => new Date(`${date}T12:00:00+05:30`);

export async function openRetail(name, { days = DAYS } = {}) {
  const s = await openShop(name);
  const { Types } = s.mongoose;
  const ctx = await s.as("owner");
  const { Category } = await import("@/models/Category");
  const cat = async (n) => (await Category.create({ shopId: s.alpha._id, name: n, key: n.toLowerCase() }))._id;
  const [shoes, sandals, boots] = [await cat("Shoes"), await cat("Sandals"), await cat("Boots")];
  const r = random(7);
  const seller = { userId: ctx.userId };
  const bills = [];
  const backs = [];
  const moves = [];
  let number = 0;

  const line = (p, v, quantity, off = 0) => {
    const list = 80000;
    const total = Math.round(list * quantity * (1 - off));
    const taxable = Math.round(total / 1.12);
    const gst = total - taxable;
    return { variantId: v._id, productId: new Types.ObjectId(p.id), productName: p.name, articleNumber: p.article, sku: v.sku, size: v.size, colour: v.colour, quantity, gstRate: 12, hsnCode: "6403", mrpPaise: 100000, listPricePaise: list, unitPricePaise: Math.round(total / quantity), discount: null, grossPaise: list * quantity, discountPaise: list * quantity - total, billDiscountPaise: 0, taxablePaise: taxable, cgstPaise: Math.floor(gst / 2), sgstPaise: gst - Math.floor(gst / 2), igstPaise: 0, totalPaise: total, payablePaise: total, costPaise: 50000 * quantity, costSource: "product", priceKept: false };
  };
  const bill = (p, v, quantity, date, branch = s.main, more = {}) => {
    const l = line(p, v, quantity, more.off);
    const doc = {
      _id: new Types.ObjectId(), shopId: s.alpha._id, branchId: branch._id, branchName: branch.name, number: `T/${++number}`, date, documentType: "tax_invoice", seller: { name: "Test" }, customerId: null, customer: null, cashierId: new Types.ObjectId(seller.userId), cashierName: "Test Owner",
      lines: [l], billDiscount: null, taxMode: "inclusive", supplyType: "intra", placeOfSupply: "33",
      totals: { quantity, grossPaise: l.grossPaise, discountPaise: l.discountPaise, billDiscountPaise: 0, taxablePaise: l.taxablePaise, cgstPaise: l.cgstPaise, sgstPaise: l.sgstPaise, igstPaise: 0, roundOffPaise: 0, totalPaise: l.totalPaise, costPaise: l.costPaise },
      payments: [{ method: "cash", amountPaise: l.totalPaise, reference: "", receivedPaise: l.totalPaise, changePaise: 0, verification: "manual" }],
      discountApprovedBy: "", notes: "", heldBillId: null, exchangeOf: null, offline: null, status: "completed", returned: [], refundedPaise: 0, lockToken: "", lockedUntil: null, createdAt: more.recorded ?? noon(date), updatedAt: noon(date),
    };
    bills.push(doc);
    return doc;
  };
  const back = (sale, kind, date, reason = "size", quantity = sale.lines[0].quantity, condition = "resellable") => {
    const l = sale.lines[0];
    const doc = { _id: new Types.ObjectId(), shopId: s.alpha._id, kind, number: `R/${++number}`, date, saleId: sale._id, saleNumber: sale.number, saleDate: sale.date, branchId: sale.branchId, branchName: sale.branchName, customerId: null, customerName: "", lines: [{ ...l, line: 0, quantity, reason, condition, restocked: condition === "resellable", refundPaise: l.totalPaise }], totals: { quantity, refundPaise: l.totalPaise, taxablePaise: l.taxablePaise, cgstPaise: l.cgstPaise, sgstPaise: l.sgstPaise, igstPaise: 0, roundOffPaise: 0 }, refunds: [], exchange: null, notes: "", createdBy: new Types.ObjectId(seller.userId), createdByName: "Test Owner", createdAt: noon(date) };
    backs.push(doc);
    return doc;
  };
  const move = (p, v, branch, date, before, after) =>
    moves.push({ _id: new Types.ObjectId(), shopId: s.alpha._id, branchId: branch._id, productId: new Types.ObjectId(p.id), variantId: v._id, operationId: new Types.ObjectId(), line: 0, type: "adjustment", quantityBefore: before, quantityChange: after - before, quantityAfter: after, reason: "", reference: "", performedBy: new Types.ObjectId(seller.userId), snapshot: { productName: p.name, articleNumber: p.article, sku: v.sku, size: v.size, colour: v.colour, branchName: branch.name, performedByName: "Test Owner" }, createdAt: noon(date) });

  const products = {};
  /** rate(day) pairs a day over both branches; stock: pairs of each size now, main and second. */
  async function add(article, name, { rate = null, since = days, stock = [6, 6], category = shoes, more = {}, second = 0.3, until = 0 }) {
    const made = await s.product(ctx, article, { name, sizes: SIZES, colours: [{ name: "Black", hex: "#111111" }], categoryId: String(category), ...more }, 1);
    const p = { ...made, name, article };
    const branches = [[s.main, 1 - second, 0], [s.second, second, 1]].filter((b) => b[1] > 0);
    for (const v of p.list) {
      const share = CURVE[SIZES.indexOf(v.size)] / (p.list.length / SIZES.length);
      for (const [branch, part, k] of branches) {
        move(p, v, branch, dayBack(since), 0, 40);
        const quantity = Array.isArray(stock[k]) ? stock[k][SIZES.indexOf(v.size)] : stock[k];
        await s.Inventory.updateOne({ branchId: branch._id, variantId: v._id }, { $set: { quantity }, $setOnInsert: { shopId: s.alpha._id, productId: new Types.ObjectId(p.id), lowStockThreshold: 0 } }, { upsert: true });
        if (rate) for (let d = since; d > until; d--) {
          const q = r.poisson(rate(days - d) * share * part);
          if (q) bill(p, v, q, dayBack(d), branch);
        }
      }
    }
    return (products[article] = p);
  }

  // Sells steadily; the best size is finished at Main while Second has plenty.
  await add("RUN1", "Stride Runner", { rate: () => 1.4, stock: [[3, 2, 0, 3, 3], [12, 20, 30, 20, 12]] });
  for (let i = 1; i <= 9; i++) await add(`WALK${i}`, `City Walker ${i}`, { rate: () => 0.25 + i * 0.07, stock: [5, 3], category: i % 2 ? shoes : sandals });
  // Rose to three times its pace in the last six weeks.
  await add("RISE1", "Rise Trainer", { rate: (d) => (d > days - 42 ? 1.5 : 0.4), stock: [3, 2] });
  // Nothing sold for 200 days.
  await add("OLD1", "Old Boot", { rate: () => 0.3, until: 200, stock: [6, 0], category: boots });
  // Ten days in the shop.
  await add("NEW1", "Fresh Sneaker", { since: 10, stock: [4, 0] });
  // Alone in its category and never sold.
  await add("SOLO1", "Lone Clog", { since: 5, stock: [2, 0], more: { categoryId: "" } });
  const flush = async () => {
    for (const [model, list] of [[s.Sale, bills], [s.SalesReturn, backs], [s.StockMovement, moves]]) {
      for (let i = 0; i < list.length; i += 1000) await model.collection.insertMany(list.slice(i, i + 1000));
      list.length = 0;
    }
  };
  // One product comes back far more often than the rest, mostly for its size.
  const walk = bills.filter((b) => b.lines[0].articleNumber === "WALK5");
  walk.filter((_, i) => i % 3 === 0).slice(0, 24).forEach((b, i) => back(b, "return", b.date, i % 4 ? "size" : "defective"));
  await flush();
  // The first arrivals the products were made with are part of today, not of the past.
  return { ...s, ctx, products, bill, back, move, flush, categories: { shoes, sandals, boots }, id: () => new Types.ObjectId(), token: () => randomBytes(12).toString("hex") };
}
