import "server-only";
import type { Types } from "mongoose";
import { compareSizes, movementLabel, normalizeKey, sizeSystemLabel, type MovementType } from "@/lib/inventory/constants";
import { zonedDayStart } from "@/lib/inventory/stock";
import { addDays } from "@/lib/purchases/constants";
import { billingSetup, unitCosts } from "@/lib/sales/common";
import { netPaise, pairsReturned, pairsSold, grossProfitPaise, tally, type Tally } from "@/lib/sales/tally";
import { Inventory } from "@/models/Inventory";
import { ProductVariant } from "@/models/ProductVariant";
import { Sale } from "@/models/Sales";
import { StockCount } from "@/models/StockCount";
import { StockMovement } from "@/models/StockMovement";
import { StockTransfer } from "@/models/StockTransfer";
import { namesOf, productsById, type ProductInfo } from "./names";
import { daysIn, type Range } from "./period";
import type { Body } from "./sales";
import { oid, reportHref, salesScope, sizeName, type ReportScope } from "./scope";
import { pct, round2, type Column, type Metric, type Row } from "./types";

// --- Stock as it is now -----------------------------------------------------------

type Item = {
  variantId: string;
  productId: string;
  branchId: string;
  size: string;
  sizeSystem: string;
  colour: string;
  sku: string;
  quantity: number;
  threshold: number;
  moved: boolean;
  /** Item and product still on sale. */
  active: boolean;
  costPaise: number | null;
  costSource: "receipt" | "product" | "none";
  mrpPaise: number;
};

const costSetup = async (s: ReportScope) => (await billingSetup(s.ctx)).chargesGst;

/**
 * Stock rows in scope with the cost of a pair: the last goods received, else
 * the product's purchase price, else unknown. The same rule bills use, so
 * stock and cost of goods speak of the same cost.
 */
async function stockItems(s: ReportScope, withCost = s.costs): Promise<{ items: Item[]; products: Map<string, ProductInfo> }> {
  const shopId = s.ctx.shop.id;
  const only = s.products ? { productId: { $in: s.products } } : {};
  const [rows, variants, products] = await Promise.all([
    Inventory.find({ shopId, branchId: { $in: s.branchIds }, ...only }).select("branchId variantId productId quantity lowStockThreshold movementCount").lean(),
    ProductVariant.find({ shopId, ...only }).select("productId size colour sku purchasePrice status").lean(),
    productsById(s.ctx, s.products),
  ]);
  const prices = withCost ? new Map((await (await import("@/models/Product")).Product.find({ shopId, ...(s.products ? { _id: { $in: s.products } } : {}) }).select("purchasePrice").lean()).map((p) => [String(p._id), p.purchasePrice])) : null;
  const byId = new Map(variants.map((v) => [String(v._id), v]));
  const held = new Set(rows.filter((r) => r.quantity > 0).map((r) => String(r.variantId)));
  const costs = prices
    ? await unitCosts(
        s.ctx,
        variants.filter((v) => held.has(String(v._id))).map((v) => ({ variantId: v._id, purchasePricePaise: v.purchasePrice ?? prices.get(String(v.productId)) ?? 0 })),
        await costSetup(s),
      )
    : null;
  const items: Item[] = [];
  for (const r of rows) {
    const v = byId.get(String(r.variantId));
    const p = products.get(String(r.productId));
    if (!v || !p) continue;
    if (s.filters.size && s.filters.size !== `${p.sizeSystem}|${v.size}`) continue;
    if (s.filters.colour && normalizeKey(s.filters.colour) !== normalizeKey(v.colour)) continue;
    const c = costs?.get(String(v._id));
    items.push({ variantId: String(v._id), productId: p.id, branchId: String(r.branchId), size: v.size, sizeSystem: p.sizeSystem, colour: v.colour, sku: v.sku, quantity: r.quantity, threshold: r.lowStockThreshold, moved: r.movementCount > 0, active: v.status === "active" && p.status !== "archived", costPaise: c && c.costSource !== "none" ? c.costPaise : null, costSource: c?.costSource ?? "none", mrpPaise: p.mrp });
  }
  return { items, products };
}

const value = (list: Item[]) => list.reduce((t, i) => t + Math.max(0, i.quantity) * (i.costPaise ?? 0), 0);
const pairs = (list: Item[]) => list.reduce((t, i) => t + i.quantity, 0);

export async function stockValue(s: ReportScope) {
  if (!s.costs) {
    const [r] = await Inventory.aggregate<{ n: number }>([{ $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds } } }, { $group: { _id: null, n: { $sum: "$quantity" } } }]);
    return { pairs: r?.n ?? 0, value: null };
  }
  const { items } = await stockItems(s);
  return { pairs: pairs(items), value: value(items) };
}

export const STOCK_VALUE_METHOD = "Stock value is pairs in stock now at the last recorded cost of each size and colour: the last goods received, else the product's purchase price. It is not FIFO, because the cost of each older pair still in stock is not recorded separately.";

const group = <T,>(list: T[], key: (t: T) => string) => {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const have = out.get(k);
    if (have) have.push(x);
    else out.set(k, [x]);
  }
  return out;
};

/** Pairs sold per day over the last 90 days, by item, to judge how long stock lasts. */
async function rates(s: ReportScope) {
  const rows = await tally({ ...salesScope(s, { from: addDays(s.today, -89), to: s.today }), bill: {} }, "variant", s.timeZone);
  return new Map(rows.map((r) => [r.key, Math.max(0, r.pairs - r.backPairs) / 90]));
}

export async function inventoryReport(s: ReportScope): Promise<Body> {
  const { items, products } = await stockItems(s);
  const low = items.filter((i) => i.active && i.quantity > 0 && i.quantity <= i.threshold);
  const out = items.filter((i) => i.active && i.quantity <= 0 && i.moved);
  const inStock = items.filter((i) => i.quantity > 0);
  const unknown = inStock.filter((i) => i.costPaise === null);
  const fromProduct = inStock.filter((i) => i.costSource === "product");
  const metrics: Metric[] = [
    { key: "products", label: "Products in stock", type: "int", value: new Set(inStock.map((i) => i.productId)).size, help: "Products with at least one pair at the chosen branches." },
    { key: "variants", label: "Sizes and colours in stock", type: "int", value: new Set(inStock.map((i) => i.variantId)).size, help: "Different sizes and colours with at least one pair." },
    { key: "pairs", label: "Pairs in stock", type: "int", value: pairs(items), help: "All pairs at the chosen branches at this moment." },
    { key: "low", label: "Low", type: "int", value: low.length, help: "Sizes at a branch with stock, at or below their alert level.", better: "down", href: reportHref(s, "inventory", { view: "low" }) },
    { key: "out", label: "Out of stock", type: "int", value: out.length, help: "Sizes at a branch that had stock before and have none now.", better: "down", href: reportHref(s, "inventory", { view: "out" }) },
    ...(s.costs ? [{ key: "value", label: "Value at cost", type: "money", value: value(items), help: "Pairs at the last recorded cost of each size." } as Metric] : []),
    { key: "mrp", label: "Value at MRP", type: "money", value: inStock.reduce((t, i) => t + i.quantity * i.mrpPaise, 0), help: "Pairs at the printed MRP, GST included. Not what the stock cost, nor what it will sell for." },
  ];
  const warnings = s.costs
    ? [
        ...(unknown.length ? [`${pairs(unknown)} pairs have no recorded cost and are left out of the value at cost.`] : []),
        ...(fromProduct.length ? [`${pairs(fromProduct)} pairs are valued at the product's purchase price, because no goods receipt is recorded for them.`] : []),
      ]
    : [];
  const notes = ["Stock is counted at this moment. Date filters do not apply.", ...(s.costs ? [STOCK_VALUE_METHOD] : [])];
  const branch = new Map(s.branches.map((b) => [b.id, b.name]));

  if (s.view === "low" || s.view === "out" || s.view === "over" || s.view === "missing") {
    const rate = s.view === "over" ? await rates(s) : null;
    const held = rate ? group(items, (i) => i.variantId) : null;
    const over = rate
      ? [...held!.values()].flatMap((list) => {
          const n = pairs(list);
          const perDay = rate.get(list[0].variantId) ?? 0;
          const cover = perDay ? Math.round(n / perDay) : null;
          return n >= s.settings.overstockPairs && (cover === null || cover > s.settings.overstockDays) ? [{ item: list[0], n, cover, cost: list[0].costPaise }] : [];
        })
      : [];
    const cells = (i: Item) => ({ name: products.get(i.productId)!.name, article: products.get(i.productId)!.article, sku: i.sku, size: sizeName(`${i.sizeSystem}|${i.size}`), colour: i.colour });
    const list: Row[] =
      s.view === "over"
        ? over.sort((a, b) => b.n - a.n).map((o) => ({ key: o.item.variantId, href: `/w/${s.ctx.shop.slug}/products/${o.item.productId}`, cells: { ...cells(o.item), quantity: o.n, cover: o.cover, ...(s.costs ? { value: o.cost === null ? null : o.n * o.cost } : {}) } }))
        : (s.view === "low" ? low : s.view === "out" ? out : [...unknown, ...fromProduct])
            .sort((a, b) => a.quantity - b.quantity || a.sku.localeCompare(b.sku))
            .map((i) => ({ key: `${i.branchId}-${i.variantId}`, href: `/w/${s.ctx.shop.slug}/products/${i.productId}`, cells: { ...cells(i), branch: branch.get(i.branchId) ?? "", quantity: i.quantity, threshold: i.threshold, source: i.costSource === "none" ? "No cost" : "Product's purchase price" } }));
    const title = { low: "Low stock", out: "Out of stock", over: "Too much stock", missing: "Stock with a missing or less certain cost" }[s.view];
    return {
      metrics,
      charts: [],
      tables: [
        {
          id: "items",
          title,
          note: s.view === "over" ? `Sizes with at least ${s.settings.overstockPairs} pairs that would last more than ${s.settings.overstockDays} days at the pace of the last 90 days. The owner can change these limits.` : undefined,
          columns: [
            { key: "name", label: "Product", type: "text" },
            { key: "article", label: "Article", type: "code" },
            { key: "size", label: "Size", type: "text" },
            { key: "colour", label: "Colour", type: "text" },
            { key: "sku", label: "SKU", type: "code" },
            ...(s.view === "over" ? [] : [{ key: "branch", label: "Branch", type: "text" } as Column]),
            { key: "quantity", label: "Pairs", type: "int", sum: true },
            ...(s.view === "over" ? [{ key: "cover", label: "Days it will last", type: "int" } as Column, ...(s.costs ? [{ key: "value", label: "Value at cost", type: "money", sum: true } as Column] : [])] : s.view === "missing" ? [{ key: "source", label: "Cost from", type: "text" } as Column] : [{ key: "threshold", label: "Alert at", type: "int" } as Column]),
          ],
          rows: list,
          empty: { low: "No size is running low.", out: "No size has sold out.", over: "Nothing is overstocked by these limits.", missing: "Every pair in stock has a cost from goods received." }[s.view],
        },
      ],
      warnings,
      notes: s.view === "over" ? ["A dash under \"Days it will last\" means nothing sold in 90 days.", ...notes] : notes,
    };
  }

  const named = s.view === "category" || s.view === "brand" ? await namesOf(s.ctx, s.view) : null;
  const key = (i: Item) => {
    const p = products.get(i.productId)!;
    return s.view === "product" ? p.id : s.view === "branch" ? i.branchId : s.view === "category" ? p.categoryId : s.view === "brand" ? p.brandId : s.view === "size" ? `${i.sizeSystem}|${i.size}` : normalizeKey(i.colour);
  };
  const rows = [...group(items, key)].map(([k, list]) => {
    const p = products.get(list[0].productId)!;
    return {
      key: k || "none",
      label: s.view === "product" ? p.name : s.view === "branch" ? (branch.get(k) ?? "") : named ? named(k) : s.view === "size" ? sizeName(k) : list[0].colour,
      system: list[0].sizeSystem,
      size: list[0].size,
      product: s.view === "product" ? p : null,
      cells: {
        products: new Set(list.filter((i) => i.quantity > 0).map((i) => i.productId)).size,
        variants: new Set(list.filter((i) => i.quantity > 0).map((i) => i.variantId)).size,
        pairs: pairs(list),
        low: list.filter((i) => i.active && i.quantity > 0 && i.quantity <= i.threshold).length,
        out: list.filter((i) => i.active && i.quantity <= 0 && i.moved).length,
        mrp: list.reduce((t, i) => t + Math.max(0, i.quantity) * i.mrpPaise, 0),
        ...(s.costs ? { value: value(list), unknown: pairs(list.filter((i) => i.quantity > 0 && i.costPaise === null)) } : {}),
      },
    };
  });
  rows.sort(s.view === "size" ? (a, b) => a.system.localeCompare(b.system) || compareSizes(a.size, b.size) : (a, b) => b.cells.pairs - a.cells.pairs || a.label.localeCompare(b.label));
  const noun = { product: "product", branch: "branch", category: "category", brand: "brand", size: "size", colour: "colour" }[s.view]!;
  return {
    metrics,
    charts: rows.some((r) => r.cells.pairs > 0) ? [{ id: "stock", kind: "bars", type: "int", title: `Pairs in stock by ${noun}`, items: rows.filter((r) => r.cells.pairs > 0).slice(0, s.view === "size" ? 24 : 10).map((r) => ({ label: r.label, sub: r.product?.article, value: r.cells.pairs })), wide: true }] : [],
    tables: [
      {
        id: "stock",
        title: `Stock by ${noun}`,
        columns: [
          { key: "name", label: noun[0].toUpperCase() + noun.slice(1), type: "text" },
          ...(s.view === "product" ? [{ key: "article", label: "Article", type: "code" } as Column] : [{ key: "products", label: "Products", type: "int" } as Column]),
          { key: "variants", label: "Sizes and colours", type: "int" },
          { key: "pairs", label: "Pairs", type: "int", sum: true },
          { key: "low", label: "Low", type: "int", sum: true },
          { key: "out", label: "Out of stock", type: "int", sum: true },
          ...(s.costs ? [{ key: "value", label: "Value at cost", type: "money", sum: true } as Column, { key: "unknown", label: "Pairs without cost", type: "int", sum: true } as Column] : []),
          { key: "mrp", label: "Value at MRP", type: "money", sum: true },
        ],
        rows: rows.map((r) => ({ key: r.key, image: r.product ? r.product.image : undefined, href: r.product ? `/w/${s.ctx.shop.slug}/products/${r.product.id}` : undefined, cells: { name: r.label, article: r.product?.article ?? "", ...r.cells } })),
        empty: "No stock is recorded at these branches yet.",
      },
    ],
    warnings,
    notes: s.view === "size" ? ["Sizes of different systems (UK, EU, US, kids) are listed apart and never added together.", ...notes] : notes,
  };
}

// --- What sells, in which size and colour ------------------------------------------

/** Best sellers, size and colour demand, and the size by colour map. */
export async function productsReport(s: ReportScope): Promise<Body> {
  const scope = salesScope(s);
  const dim = s.view === "best" ? "product" : s.view === "sizes" ? "size" : s.view === "colours" ? "colour" : "variant";
  const [sold, { items, products }] = await Promise.all([tally(scope, dim, s.timeZone), stockItems(s, false)]);
  const net = (t: Tally) => t.pairs - t.backPairs;
  const through = (t: number, stock: number) => (t + stock > 0 ? pct(Math.max(0, t), Math.max(0, t) + stock) : null);
  const note = "Sell-through is pairs sold after returns, out of those pairs plus what is in stock now.";
  const metrics: Metric[] = [];

  if (s.view === "best") {
    const stock = group(items, (i) => i.productId);
    const names = await namesOf(s.ctx, "brand");
    const cats = await namesOf(s.ctx, "category");
    const rows = sold.filter((t) => net(t) > 0).sort((a, b) => net(b) - net(a) || netPaise(b) - netPaise(a));
    return {
      metrics: [
        { key: "products", label: "Products sold", type: "int", value: rows.length, help: "Products with pairs sold after returns." },
        { key: "pairs", label: "Pairs after returns", type: "int", value: sold.reduce((n, t) => n + net(t), 0), help: "Pairs billed less pairs that came back in the period." },
        { key: "top", label: "Share of the top five", type: "pct", value: pct(rows.slice(0, 5).reduce((n, t) => n + net(t), 0), rows.reduce((n, t) => n + net(t), 0)), help: "How much of all pairs sold came from the five best sellers." },
      ],
      charts: rows.length ? [{ id: "best", kind: "bars", type: "int", title: "Best sellers", note: "Pairs after returns", items: rows.slice(0, 10).map((t) => ({ label: products.get(t.key)?.name ?? t.label, sub: products.get(t.key)?.article ?? t.sub, value: net(t) })), wide: true }] : [],
      tables: [
        {
          id: "best",
          title: "Best sellers",
          columns: [
            { key: "name", label: "Product", type: "text" },
            { key: "article", label: "Article", type: "code" },
            { key: "brand", label: "Brand", type: "text" },
            { key: "category", label: "Category", type: "text" },
            { key: "pairs", label: "Pairs after returns", type: "int", sum: true },
            { key: "net", label: "Net sales", type: "money", sum: true },
            ...(s.profit ? [{ key: "profit", label: "Gross profit", type: "money" } as Column] : []),
            { key: "stock", label: "In stock now", type: "int", sum: true },
            { key: "through", label: "Sell-through", type: "pct" },
          ],
          rows: rows.map((t) => {
            const p = products.get(t.key);
            const have = pairs(stock.get(t.key) ?? []);
            return { key: t.key, image: p?.image ?? null, href: reportHref(s, "products", { product: t.key, view: "heatmap" }), cells: { name: p?.name ?? t.label, article: p?.article ?? t.sub, brand: names(p?.brandId), category: cats(p?.categoryId), pairs: net(t), net: netPaise(t), ...(s.profit ? { profit: grossProfitPaise(t) } : {}), stock: have, through: through(net(t), have) } };
          }),
          empty: "Nothing was sold in this period.",
        },
      ],
      warnings: [],
      notes: [note, ...(s.profit ? ["Gross profit covers only pairs whose cost was recorded; a dash means none was."] : [])],
    };
  }

  if (s.view === "sizes" || s.view === "colours") {
    const isSize = s.view === "sizes";
    const stock = group(items, (i) => (isSize ? `${i.sizeSystem}|${i.size}` : i.colour.toLowerCase()));
    const keys = new Set([...sold.map((t) => t.key), ...stock.keys()]);
    const all = [...keys]
      .map((k) => {
        const t = sold.find((x) => x.key === k);
        const list = stock.get(k) ?? [];
        const [system, size] = isSize ? k.split("|") : ["", ""];
        return { k, system, size, label: isSize ? sizeName(k) : (t?.label ?? list[0]?.colour ?? k), sold: t ? pairsSold(t) : 0, net: t ? net(t) : 0, paise: t ? netPaise(t) : 0, returned: t ? pairsReturned(t) : 0, exchanged: t?.exchangedPairs ?? 0, stock: pairs(list), out: list.filter((i) => i.active && i.moved && i.quantity <= 0).length };
      })
      .filter((r) => (r.sold || r.stock || r.returned) && (!s.system || !isSize || r.system === s.system));
    all.sort(isSize ? (a, b) => a.system.localeCompare(b.system) || compareSizes(a.size, b.size) : (a, b) => b.net - a.net || b.stock - a.stock);
    const totalBySystem = new Map<string, number>();
    for (const r of all) totalBySystem.set(r.system, (totalBySystem.get(r.system) ?? 0) + Math.max(0, r.net));
    const systems = [...new Set(all.map((r) => r.system))];
    const days = daysIn(s.period);
    // Wanted but nearly gone: less than two weeks of stock at the pace of this period.
    const short = all.filter((r) => r.net >= 3 && r.stock < (r.net / days) * 14).sort((a, b) => b.net - a.net);
    const best = all.length ? [...all].sort((a, b) => b.net - a.net)[0] : null;
    if (best && best.net > 0) metrics.push({ key: "pairs", label: `Pairs of ${best.label}, the most sold`, type: "int", value: best.net, help: "Pairs after returns." });
    metrics.push({ key: "short", label: isSize ? "Sizes selling out" : "Colours selling out", type: "int", value: short.length, help: "At least 3 pairs sold, and less than two weeks of stock left at the pace of this period.", better: "down" });
    return {
      metrics,
      charts: (isSize ? systems : [""])
        .map((system) => ({ system, list: all.filter((r) => r.system === system) }))
        .filter((g) => g.list.length)
        .map((g) => ({ id: `demand-${g.system || "all"}`, kind: "columns" as const, type: "int" as const, title: isSize ? `${sizeSystemLabel(g.system)} sizes: sold and in stock` : "Colours: sold and in stock", note: "Pairs", labels: g.list.slice(0, 20).map((r) => r.label), ticks: g.list.slice(0, 20).map((r) => (isSize ? r.size : r.label)), series: [{ name: "Sold after returns", values: g.list.slice(0, 20).map((r) => r.net) }, { name: "In stock now", values: g.list.slice(0, 20).map((r) => r.stock) }], wide: true })),
      tables: [
        ...(short.length
          ? [{ id: "short", title: "High demand, little stock", note: "At least 3 pairs sold, and under two weeks of stock left at this pace.", columns: [{ key: "name", label: isSize ? "Size" : "Colour", type: "text" } as Column, { key: "net", label: "Sold after returns", type: "int" } as Column, { key: "stock", label: "In stock now", type: "int" } as Column, { key: "left", label: "Days it will last", type: "int" } as Column], rows: short.map((r) => ({ key: r.k, cells: { name: r.label, net: r.net, stock: r.stock, left: Math.floor(r.stock / (r.net / days)) } })), totals: null }]
          : []),
        {
          id: "demand",
          title: isSize ? "Size demand" : "Colour demand",
          columns: [
            { key: "name", label: isSize ? "Size" : "Colour", type: "text" },
            { key: "sold", label: "Pairs sold", type: "int", sum: true },
            { key: "returned", label: "Returned", type: "int", sum: true },
            { key: "exchanged", label: "Of them exchanged", type: "int", sum: true },
            { key: "rate", label: "Return rate", type: "pct" },
            { key: "net", label: "Net sales", type: "money", sum: true },
            { key: "share", label: isSize ? "Share of its size system" : "Share", type: "pct" },
            { key: "stock", label: "In stock now", type: "int", sum: true },
            { key: "out", label: "Sold-out items", type: "int", sum: true },
            { key: "through", label: "Sell-through", type: "pct" },
          ],
          rows: all.map((r) => ({ key: r.k, href: r.sold ? reportHref(s, "sales", { [isSize ? "size" : "colour"]: r.k, view: "bills" }) : undefined, cells: { name: r.label, sold: r.sold, returned: r.returned, exchanged: r.exchanged, rate: pct(r.returned, r.sold), net: r.paise, share: pct(Math.max(0, r.net), totalBySystem.get(r.system) ?? 0), stock: r.stock, out: r.out, through: through(r.net, r.stock) } })),
          empty: "Nothing was sold and nothing is in stock.",
        },
      ],
      warnings: isSize && systems.length > 1 ? ["Your products use more than one size system. Each has its own chart and share: a UK 8 and an EU 42 are not added together."] : [],
      notes: [note, isSize ? "Slow sizes are the ones with stock and a low sell-through." : "Colours are matched by name, whatever the capital letters. \"Sold-out items\" counts sizes at a branch that had stock and have none now.", "Which sizes people swap for which is under Returns and exchanges."],
    };
  }

  // Size by colour
  const variant = new Map(items.map((i) => [i.variantId, i]));
  const ids = sold.map((t) => t.key).filter((id) => !variant.has(id));
  if (ids.length) {
    const rows = await ProductVariant.find({ shopId: s.ctx.shop.id, _id: { $in: ids.map(oid) } }).select("productId size colour sku").lean();
    const info = await productsById(s.ctx, rows.map((r) => r.productId));
    for (const v of rows) variant.set(String(v._id), { variantId: String(v._id), productId: String(v.productId), branchId: "", size: v.size, sizeSystem: info.get(String(v.productId))?.sizeSystem ?? "custom", colour: v.colour, sku: v.sku, quantity: 0, threshold: 0, moved: false, active: false, costPaise: null, costSource: "none", mrpPaise: 0 });
  }
  type Cell = { net: number; sold: number; paise: number; stock: number; returned: number };
  const systems = new Map<string, { cells: Map<string, Cell>; sizes: Set<string>; colours: Map<string, string>; pairs: number }>();
  const at = (i: Pick<Item, "sizeSystem" | "size" | "colour">) => {
    const g = systems.get(i.sizeSystem) ?? { cells: new Map(), sizes: new Set(), colours: new Map(), pairs: 0 };
    systems.set(i.sizeSystem, g);
    g.sizes.add(i.size);
    const c = normalizeKey(i.colour);
    if (!g.colours.has(c)) g.colours.set(c, i.colour);
    const k = `${c}|${i.size}`;
    const cell = g.cells.get(k) ?? { net: 0, sold: 0, paise: 0, stock: 0, returned: 0 };
    g.cells.set(k, cell);
    return { g, cell };
  };
  for (const i of items) if (i.quantity) at(i).cell.stock += i.quantity;
  for (const t of sold) {
    const v = variant.get(t.key);
    if (!v) continue;
    const { g, cell } = at(v);
    cell.net += net(t);
    cell.sold += pairsSold(t);
    cell.paise += netPaise(t);
    cell.returned += pairsReturned(t);
    g.pairs += Math.max(0, net(t));
  }
  const found = [...systems].sort((a, b) => b[1].pairs - a[1].pairs);
  const picked = found.find(([k]) => k === s.system) ?? found[0];
  if (!picked) return { metrics, charts: [], tables: [{ id: "map", title: "Size and colour map", columns: [{ key: "name", label: "Colour", type: "text" }], rows: [], empty: "Nothing was sold and nothing is in stock." }], warnings: [], notes: [] };
  const [system, g] = picked;
  const sizes = [...g.sizes].sort(compareSizes);
  const read = (c: Cell | undefined): number | null => (!c ? null : s.metric === "net" ? c.paise : s.metric === "stock" ? c.stock : s.metric === "returns" ? c.returned : s.metric === "through" ? through(c.net, c.stock) : c.net);
  const colours = [...g.colours].map(([k, label]) => ({ k, label, total: sizes.reduce((n, z) => n + (g.cells.get(`${k}|${z}`)?.net ?? 0), 0) })).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)).slice(0, 40);
  const type = s.metric === "net" ? "money" : s.metric === "through" ? "pct" : "int";
  const title = { pairs: "Pairs sold after returns", net: "Net sales", stock: "Pairs in stock now", returns: "Pairs returned", through: "Sell-through" }[s.metric]!;
  return {
    metrics,
    charts: [{ id: "map", kind: "heatmap", type, title: `${title}, ${sizeSystemLabel(system)} sizes`, rows: colours.map((c) => c.label), columns: sizes, rowName: "Colour", columnName: "Size", values: colours.map((c) => sizes.map((z) => read(g.cells.get(`${c.k}|${z}`)))), wide: true }],
    tables: [
      {
        id: "map",
        title: `${title} by size and colour`,
        columns: [{ key: "name", label: "Colour", type: "text" }, ...sizes.map((z) => ({ key: `s${z}`, label: system === "free" ? z : `${sizeSystemLabel(system)} ${z}`, type, sum: s.metric !== "through" }) as Column), ...(s.metric === "through" ? [] : [{ key: "all", label: "All sizes", type, sum: true } as Column])],
        rows: colours.map((c) => {
          const cells = sizes.map((z) => read(g.cells.get(`${c.k}|${z}`)));
          return { key: c.k, cells: { name: c.label, ...Object.fromEntries(sizes.map((z, i) => [`s${z}`, cells[i]])), all: cells.reduce<number>((n, v) => n + (v ?? 0), 0) } };
        }),
      },
    ],
    warnings: found.length > 1 ? [`Showing ${sizeSystemLabel(system)} sizes. ${found.filter(([k]) => k !== system).map(([k]) => sizeSystemLabel(k)).join(", ")} sizes have their own map; choose them above.`] : [],
    notes: [note, "An empty square means that size and colour was neither sold nor stocked."],
  };
}

// --- Fast, slow and dead stock ----------------------------------------------------

export const SPEEDS = {
  fast: "Fast",
  steady: "Steady",
  slow: "Slow",
  idle: "Not moving",
  dead: "Dead stock",
  never: "Never sold",
  new: "New",
  seasonal: "May be seasonal",
  out: "Out of stock",
  unknown: "History incomplete",
} as const;
export type Speed = keyof typeof SPEEDS;

/** Rules only, in this order; the owner sets the limits. */
export function speedOf(p: { stock: number; soldInWindow: number; days: number; age: number | null; sinceSale: number | null; soldThisSeasonLastYear: number }, r: ReportScope["settings"]): Speed {
  const per30 = (p.soldInWindow / p.days) * 30;
  if (p.stock <= 0) return "out";
  if (p.age === null) return p.soldInWindow > 0 ? (per30 >= r.fastPairs ? "fast" : per30 < r.slowPairs ? "slow" : "steady") : "unknown";
  if (p.age < r.newDays) return "new";
  const quiet = p.sinceSale ?? p.age;
  // Sold at this time last year but not lately: it may only sell in its season.
  if (quiet >= r.idleDays && p.soldThisSeasonLastYear >= 3) return "seasonal";
  if (quiet >= r.deadDays) return "dead";
  if (p.sinceSale === null) return "never";
  if (quiet >= r.idleDays) return "idle";
  return per30 >= r.fastPairs ? "fast" : per30 < r.slowPairs ? "slow" : "steady";
}

const INWARD: MovementType[] = ["opening", "stock_in", "purchase", "return", "transfer_in", "purchase_return_reversal", "correction"];
const DAY = 864e5;

export async function ageingReport(s: ReportScope): Promise<Body> {
  const shopId = s.ctx.shop.id;
  const window: Range = { from: addDays(s.today, 1 - s.days), to: s.today };
  const lastYear: Range = { from: addDays(window.from, -365), to: addDays(s.today, -365 + s.days) };
  const only = s.products ? { productId: { $in: s.products } } : {};
  const start = zonedDayStart(window.from, s.timeZone);
  const [{ items, products }, sold, season, last, inward, change] = await Promise.all([
    stockItems(s),
    tally({ ...salesScope(s, window), bill: {} }, "product", s.timeZone),
    tally({ ...salesScope(s, lastYear), bill: {} }, "product", s.timeZone),
    Sale.aggregate<{ _id: Types.ObjectId; date: string }>([
      { $match: { shopId, branchId: { $in: s.branchIds }, status: { $ne: "cancelled" }, ...(s.products ? { "lines.productId": { $in: s.products } } : {}) } },
      { $unwind: "$lines" },
      { $group: { _id: "$lines.productId", date: { $max: "$date" } } },
    ]),
    StockMovement.aggregate<{ _id: { b: Types.ObjectId; v: Types.ObjectId }; productId: Types.ObjectId; in: { d: Date; q: number }[] }>(
      [
        { $match: { shopId, branchId: { $in: s.branchIds }, ...only, type: { $in: INWARD }, quantityChange: { $gt: 0 } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: { b: "$branchId", v: "$variantId" }, productId: { $first: "$productId" }, in: { $push: { d: "$createdAt", q: "$quantityChange" } } } },
      ],
      { allowDiskUse: true },
    ),
    StockMovement.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, branchId: { $in: s.branchIds }, ...only, createdAt: { $gte: start } } }, { $group: { _id: "$productId", n: { $sum: "$quantityChange" } } }]),
  ]);
  const now = zonedDayStart(s.today, s.timeZone).getTime();
  const daysAgo = (t: number) => Math.max(0, Math.floor((now + DAY - 1 - t) / DAY));
  const arrivals = new Map(inward.map((r) => [`${r._id.b}|${r._id.v}`, r.in]));

  // Oldest pairs are taken to leave first, so what is left came with the newest arrivals.
  const BUCKETS = [30, 60, 90, 180, Infinity];
  const NAMES = ["0 to 30 days", "31 to 60 days", "61 to 90 days", "91 to 180 days", "Over 180 days"];
  const age = new Map<string, { pairs: number[]; value: number[]; unknown: number; weighted: number; known: number; first: number | null }>();
  const slot = (id: string) => {
    const a = age.get(id) ?? { pairs: [0, 0, 0, 0, 0], value: [0, 0, 0, 0, 0], unknown: 0, weighted: 0, known: 0, first: null };
    age.set(id, a);
    return a;
  };
  for (const r of inward) {
    const a = slot(String(r.productId));
    const oldest = r.in.at(-1)!.d.getTime();
    a.first = a.first === null ? oldest : Math.min(a.first, oldest);
  }
  for (const i of items) {
    if (i.quantity <= 0) continue;
    const a = slot(i.productId);
    let left = i.quantity;
    for (const x of arrivals.get(`${i.branchId}|${i.variantId}`) ?? []) {
      const n = Math.min(left, x.q);
      const d = daysAgo(x.d.getTime());
      const b = BUCKETS.findIndex((m) => d <= m);
      a.pairs[b] += n;
      a.value[b] += n * (i.costPaise ?? 0);
      a.weighted += n * d;
      a.known += n;
      if ((left -= n) <= 0) break;
    }
    a.unknown += left;
  }

  const soldBy = new Map(sold.map((t) => [t.key, t]));
  const seasonBy = new Map(season.map((t) => [t.key, Math.max(0, t.pairs - t.backPairs)]));
  const lastBy = new Map(last.map((r) => [String(r._id), r.date]));
  const changeBy = new Map(change.map((r) => [String(r._id), r.n]));
  const stock = group(items, (i) => i.productId);
  const ids = new Set([...stock.keys(), ...soldBy.keys()]);
  const rows = [...ids].flatMap((id) => {
    const p = products.get(id);
    if (!p || p.status === "archived") return [];
    const have = pairs(stock.get(id) ?? []);
    const a = age.get(id);
    const t = soldBy.get(id);
    const n = t ? Math.max(0, t.pairs - t.backPairs) : 0;
    const lastSale = lastBy.get(id) ?? null;
    const sinceSale = lastSale ? Math.max(0, Math.round((Date.parse(s.today) - Date.parse(lastSale)) / DAY)) : null;
    const first = a?.first ?? null;
    if (have <= 0 && !n && !lastSale) return [];
    const speed = speedOf({ stock: have, soldInWindow: n, days: s.days, age: first === null ? null : daysAgo(first), sinceSale, soldThisSeasonLastYear: seasonBy.get(id) ?? 0 }, s.settings);
    const opening = have - (changeBy.get(id) ?? 0);
    const held = (opening + have) / 2;
    return [{ p, have, a, sold: n, lastSale, sinceSale, speed, value: value(stock.get(id) ?? []), turn: held > 0 && opening >= 0 ? round2(n / held) : null }];
  });
  const count = (k: Speed) => rows.filter((r) => r.speed === k);
  const order = Object.keys(SPEEDS);
  const metrics: Metric[] = (["fast", "slow", "idle", "dead", "never", "new"] as Speed[]).map((k) => ({
    key: k,
    label: SPEEDS[k],
    type: "int",
    value: count(k).length,
    better: k === "fast" || k === "new" ? undefined : "down",
    help: {
      fast: `Products selling at least ${s.settings.fastPairs} pairs in 30 days.`,
      slow: `Fewer than ${s.settings.slowPairs} pairs in 30 days, but sold within ${s.settings.idleDays} days.`,
      idle: `In stock with no sale for ${s.settings.idleDays} days or more.`,
      dead: `In stock with no sale for ${s.settings.deadDays} days or more, counted from arrival if it never sold.`,
      never: `Arrived ${s.settings.newDays} to ${s.settings.deadDays} days ago and has not sold yet.`,
      new: `First arrived less than ${s.settings.newDays} days ago. Too early to judge.`,
    }[k as "fast"],
  }));
  if (s.costs) metrics.push({ key: "deadValue", label: "Money in dead stock", type: "money", value: count("dead").reduce((n, r) => n + r.value, 0), help: "Value at the last recorded cost.", better: "down" });

  const notes = [
    `Sales are counted over the last ${s.days} days. The groups follow fixed rules with limits the owner can change under Report settings; nothing is predicted.`,
    "A product is judged on all its sizes and colours together. Products that arrived recently are never called slow or dead.",
    "\"May be seasonal\" means no recent sale, but at least 3 pairs sold in the same weeks last year.",
    "Stock turn is pairs sold divided by the average of pairs at the start and end of the days chosen.",
  ];
  if (s.view === "age") {
    const total = BUCKETS.map((_, i) => rows.reduce((n, r) => n + (r.a?.pairs[i] ?? 0), 0));
    const unknown = rows.reduce((n, r) => n + (r.a?.unknown ?? (r.have > 0 ? r.have : 0)), 0);
    return {
      metrics,
      charts: total.some(Boolean) ? [{ id: "age", kind: "columns", type: "int", title: "Pairs in stock by age", labels: NAMES, ticks: NAMES.map((n) => n.replace(" days", "")), series: [{ name: "Pairs", values: total }], wide: true }] : [],
      tables: [
        {
          id: "age",
          title: "Age of stock by product",
          columns: [
            { key: "name", label: "Product", type: "text" },
            { key: "article", label: "Article", type: "code" },
            { key: "pairs", label: "Pairs", type: "int", sum: true },
            ...NAMES.map((n, i) => ({ key: `a${i}`, label: n, type: "int", sum: true }) as Column),
            { key: "unknown", label: "Age not known", type: "int", sum: true },
            { key: "average", label: "Average age in days", type: "int" },
            ...(s.costs ? [{ key: "value", label: "Value at cost", type: "money", sum: true } as Column] : []),
          ],
          rows: rows.filter((r) => r.have > 0).sort((a, b) => (b.a?.pairs[4] ?? 0) - (a.a?.pairs[4] ?? 0) || (b.a?.weighted ?? 0) - (a.a?.weighted ?? 0)).map((r) => ({ key: r.p.id, image: r.p.image, href: `/w/${s.ctx.shop.slug}/products/${r.p.id}`, cells: { name: r.p.name, article: r.p.article, pairs: r.have, ...Object.fromEntries(NAMES.map((_, i) => [`a${i}`, r.a?.pairs[i] ?? 0])), unknown: r.a?.unknown ?? r.have, average: r.a?.known ? Math.round(r.a.weighted / r.a.known) : null, value: r.value } })),
          empty: "Nothing is in stock.",
        },
      ],
      warnings: unknown ? [`The arrival of ${unknown} pairs is not in the stock history, so their age is not known.`] : [],
      notes: ["Age comes from stock history, taking the oldest pairs to be sold first. Opening stock and pairs moved between branches count from the day they were entered at the branch, so their real age may be higher.", ...notes.slice(0, 1)],
    };
  }
  rows.sort((a, b) => order.indexOf(a.speed) - order.indexOf(b.speed) || b.sold - a.sold || b.have - a.have);
  return {
    metrics,
    charts: rows.length ? [{ id: "speed", kind: "bars", type: "int", title: "Pairs in stock by how they sell", items: order.map((k) => ({ label: SPEEDS[k as Speed], value: count(k as Speed).reduce((n, r) => n + Math.max(0, r.have), 0) })).filter((i) => i.value > 0), wide: true }] : [],
    tables: [
      {
        id: "speed",
        title: "Every product by how it sells",
        columns: [
          { key: "name", label: "Product", type: "text" },
          { key: "article", label: "Article", type: "code" },
          { key: "speed", label: "Group", type: "text" },
          { key: "sold", label: `Sold in ${s.days} days`, type: "int", sum: true },
          { key: "stock", label: "In stock now", type: "int", sum: true },
          { key: "last", label: "Last sale", type: "date" },
          { key: "since", label: "Days since sale", type: "int" },
          { key: "age", label: "Average age in days", type: "int" },
          { key: "through", label: "Sell-through", type: "pct" },
          { key: "turn", label: "Stock turn", type: "decimal" },
          ...(s.costs ? [{ key: "value", label: "Value at cost", type: "money", sum: true } as Column] : []),
        ],
        rows: rows.map((r) => ({ key: r.p.id, image: r.p.image, href: `/w/${s.ctx.shop.slug}/products/${r.p.id}`, cells: { name: r.p.name, article: r.p.article, speed: SPEEDS[r.speed], sold: r.sold, stock: r.have, last: r.lastSale, since: r.sinceSale, age: r.a?.known ? Math.round(r.a.weighted / r.a.known) : null, through: r.sold + r.have > 0 ? pct(r.sold, r.sold + Math.max(0, r.have)) : null, turn: r.turn, value: r.value } })),
        empty: "No products with stock or sales yet.",
      },
    ],
    warnings: count("unknown").length ? [`${count("unknown").length} products have stock but no arrival in the stock history. They are listed as "History incomplete".`] : [],
    notes,
  };
}

// --- Movements ---------------------------------------------------------------------

export async function movementsReport(s: ReportScope): Promise<Body> {
  const shopId = s.ctx.shop.id;
  const when = { $gte: zonedDayStart(s.period.from, s.timeZone), $lt: zonedDayStart(addDays(s.period.to, 1), s.timeZone) };
  const match: Record<string, unknown> = { shopId, branchId: { $in: s.branchIds }, createdAt: when, ...(s.products ? { productId: { $in: s.products } } : {}) };
  const byType = await StockMovement.aggregate<{ _id: MovementType; n: number; in: number; out: number }>([
    { $match: match },
    { $group: { _id: "$type", n: { $sum: 1 }, in: { $sum: { $max: ["$quantityChange", 0] } }, out: { $sum: { $min: ["$quantityChange", 0] } } } },
  ]);
  const of = (t: MovementType) => byType.find((r) => r._id === t);
  const sum = (k: "in" | "out") => Math.abs(byType.reduce((n, r) => n + r[k], 0));
  const metrics: Metric[] = [
    { key: "in", label: "Pairs in", type: "int", value: sum("in"), help: "Every pair added at the chosen branches, transfers in included." },
    { key: "out", label: "Pairs out", type: "int", value: sum("out"), help: "Every pair taken off, sales and transfers out included." },
    { key: "damaged", label: "Damaged", type: "int", value: Math.abs(of("damaged")?.out ?? 0), help: "Pairs written off as damaged.", better: "down" },
    { key: "missing", label: "Missing", type: "int", value: Math.abs(of("missing")?.out ?? 0), help: "Pairs written off as missing by hand. Differences found in stock counts are corrections.", better: "down" },
    { key: "corrected", label: "Net correction", type: "int", value: (of("correction")?.in ?? 0) + (of("correction")?.out ?? 0), help: "Pairs added less pairs taken off by corrections and approved stock counts." },
  ];
  const item = (x: { productName: string; articleNumber: string; colour: string; size: string }) => ({ name: x.productName, detail: `${x.articleNumber}, ${x.colour}, size ${x.size}` });
  const notes = ["Movements are the stock history as it was written. They are never changed; a mistake is put right by another movement."];

  if (s.view === "transfers") return { metrics, charts: [], ...(await transferTable(s, when)), warnings: [], notes };
  if (s.view === "counts") {
    const rows = await StockCount.find({ shopId, branchId: { $in: s.branchIds }, status: { $in: ["approved", "submitted"] }, submittedAt: when }).sort({ submittedAt: -1 }).skip(s.skip).limit(s.limit).lean();
    const total = await StockCount.countDocuments({ shopId, branchId: { $in: s.branchIds }, status: { $in: ["approved", "submitted"] }, submittedAt: when });
    return {
      metrics,
      charts: [],
      tables: [
        {
          id: "counts",
          title: "Stock counts",
          columns: [
            { key: "number", label: "Count", type: "code" },
            { key: "date", label: "Submitted", type: "date" },
            { key: "branch", label: "Branch", type: "text" },
            { key: "scope", label: "Counted", type: "text" },
            { key: "system", label: "In SoleSync", type: "int" },
            { key: "counted", label: "Found", type: "int" },
            { key: "missing", label: "Missing", type: "int" },
            { key: "excess", label: "Extra", type: "int" },
            { key: "status", label: "Status", type: "text" },
          ],
          rows: rows.map((c) => ({ key: String(c._id), href: `/w/${s.ctx.shop.slug}/inventory/counts/${c._id}`, cells: { number: c.number, date: localDay(c.submittedAt!, s.timeZone), branch: c.branchName ?? "", scope: c.scope?.label ?? "", system: c.totals?.system ?? 0, counted: c.totals?.counted ?? 0, missing: c.totals?.missing ?? 0, excess: c.totals?.excess ?? 0, status: c.status === "approved" ? "Approved, stock corrected" : "Waiting for approval" } })),
          total,
          totals: null,
          empty: "No stock count was submitted in this period.",
        },
      ],
      warnings: [],
      notes,
    };
  }
  if (s.view === "list" || s.view === "adjustments") {
    const m = s.view === "adjustments" ? { ...match, type: { $in: ["damaged", "missing", "correction", "stock_in", "stock_out"] } } : match;
    const [total, rows] = await Promise.all([StockMovement.countDocuments(m), StockMovement.find(m).sort({ createdAt: -1, line: 1 }).skip(s.skip).limit(s.limit).lean()]);
    return {
      metrics,
      charts: [],
      tables: [
        {
          id: "movements",
          title: s.view === "list" ? "All movements" : "Damaged, missing and corrected stock",
          columns: [
            { key: "date", label: "Date", type: "date" },
            { key: "type", label: "Type", type: "text" },
            { key: "name", label: "Product", type: "text" },
            { key: "detail", label: "Size and colour", type: "text" },
            { key: "sku", label: "SKU", type: "code" },
            { key: "branch", label: "Branch", type: "text" },
            { key: "change", label: "Change", type: "int" },
            { key: "after", label: "Stock after", type: "int" },
            { key: "reason", label: "Reason", type: "text" },
            { key: "by", label: "By", type: "text" },
          ],
          rows: rows.map((r) => ({ key: String(r._id), cells: { date: localDay(r.createdAt, s.timeZone), type: movementLabel(r.type), ...item(r.snapshot), sku: r.snapshot.sku, branch: r.snapshot.branchName, change: r.quantityChange, after: r.quantityAfter, reason: [r.reason, r.reference].filter(Boolean).join(", "), by: r.snapshot.performedByName } })),
          total,
          totals: null,
          empty: "Nothing moved in this period.",
        },
      ],
      warnings: [],
      notes,
    };
  }
  const rows = byType.sort((a, b) => b.in - b.out - (a.in - a.out));
  return {
    metrics,
    charts: rows.length ? [{ id: "types", kind: "bars", type: "int", title: "Pairs moved by type", items: rows.map((r) => ({ label: movementLabel(r._id), value: r.in - r.out })), wide: true }] : [],
    tables: [
      {
        id: "types",
        title: "Movements by type",
        columns: [{ key: "name", label: "Type", type: "text" }, { key: "n", label: "Entries", type: "int", sum: true }, { key: "in", label: "Pairs in", type: "int", sum: true }, { key: "out", label: "Pairs out", type: "int", sum: true }, { key: "net", label: "Net change", type: "int", sum: true }],
        rows: rows.map((r) => ({ key: r._id, cells: { name: movementLabel(r._id), n: r.n, in: r.in, out: Math.abs(r.out), net: r.in + r.out } })),
        empty: "Nothing moved in this period.",
      },
    ],
    warnings: [],
    notes,
  };
}

export const localDay = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** Transfers that left or reached one of the member's branches. */
export async function transferTable(s: ReportScope, when: { $gte: Date; $lt: Date }): Promise<Pick<Body, "tables">> {
  const m = { shopId: s.ctx.shop.id, createdAt: when, $or: [{ fromBranchId: { $in: s.branchIds } }, { toBranchId: { $in: s.branchIds } }], ...(s.products ? { "lines.productId": { $in: s.products } } : {}) };
  const [total, rows] = await Promise.all([StockTransfer.countDocuments(m), StockTransfer.find(m).sort({ createdAt: -1 }).skip(s.skip).limit(s.limit).lean()]);
  return {
    tables: [
      {
        id: "transfers",
        title: "Transfers between branches",
        columns: [
          { key: "number", label: "Transfer", type: "code" },
          { key: "date", label: "Date", type: "date" },
          { key: "from", label: "From", type: "text" },
          { key: "to", label: "To", type: "text" },
          { key: "items", label: "Sizes", type: "int" },
          { key: "pairs", label: "Pairs", type: "int" },
          { key: "status", label: "Status", type: "text" },
          { key: "by", label: "By", type: "text" },
        ],
        rows: rows.map((t) => ({ key: String(t._id), cells: { number: t.number, date: localDay(t.createdAt, s.timeZone), from: t.snapshot.fromBranchName, to: t.snapshot.toBranchName, items: t.lines.length, pairs: t.totalQuantity, status: { completed: "Completed", pending: "In progress", failed: "Failed, nothing moved" }[t.status], by: t.createdByName } })),
        total,
        totals: null,
        empty: "No stock was transferred in this period.",
      },
    ],
  };
}
