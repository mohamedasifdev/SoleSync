import "server-only";
import type { PipelineStage, Types } from "mongoose";
import { labelOf, ORDER_STATUSES } from "@/lib/purchases/constants";
import { can } from "@/lib/rbac/context";
import { GoodsReceipt, PurchaseInvoice, PurchaseOrder, PurchaseReturn, SupplierAllocation, SupplierLedgerEntry, SupplierPayment } from "@/models/Purchasing";
import { Supplier } from "@/models/Supplier";
import { namesOf, productsById } from "./names";
import { rangeLabel, stepLabel, stepOf, stepTick, stepsIn, type Range } from "./period";
import { withPrevious, type Body } from "./sales";
import { oid, reportHref, type ReportScope } from "./scope";
import { average, pct, round2, type Column, type Metric } from "./types";

const sumOf = (k: string) => ({ $sum: `$${k}` });
const isId = (v?: string) => Boolean(v && /^[a-f0-9]{24}$/i.test(v));

/** What the ledger says is owed to each supplier: positive when the shop owes. */
export async function supplierBalances(shopId: Types.ObjectId) {
  const rows = await SupplierLedgerEntry.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId } }, { $group: { _id: "$supplierId", n: { $sum: "$amountPaise" } } }]);
  const byId = new Map(rows.map((r) => [String(r._id), r.n]));
  return { byId, owed: rows.reduce((n, r) => n + Math.max(0, r.n), 0), advance: rows.reduce((n, r) => n + Math.max(0, -r.n), 0) };
}

// --- Purchases ---------------------------------------------------------------------

type Got = { key: string; accepted: number; rejected: number };
type Billed = { key: string; pairs: number; taxable: number; gst: number; total: number };

function matches(s: ReportScope, r: Range, date: string) {
  return {
    shopId: s.ctx.shop.id,
    branchId: { $in: s.branchIds },
    [date]: { $gte: r.from, $lte: r.to },
    ...(isId(s.filters.supplier) ? { supplierId: oid(s.filters.supplier!) } : {}),
  };
}

/** Pairs received, billed and sent back, by date, product or branch. */
async function bought(s: ReportScope, r: Range, by: "date" | "product" | "branch" | "all") {
  const line: PipelineStage.FacetPipelineStage[] = s.products ? [{ $match: { "lines.productId": { $in: s.products } } }] : [];
  const id = (date: string) => (by === "date" ? `$${date}` : by === "product" ? { $toString: "$lines.productId" } : by === "branch" ? { $toString: "$branchId" } : "all");
  const [got, billed, back] = await Promise.all([
    GoodsReceipt.aggregate<Got>([{ $match: { ...matches(s, r, "receivedDate"), status: "posted" } }, { $unwind: "$lines" }, ...line, { $group: { _id: id("receivedDate"), accepted: sumOf("lines.acceptedQty"), rejected: sumOf("lines.rejectedQty") } }, { $project: { _id: 0, key: "$_id", accepted: 1, rejected: 1 } }]),
    can(s.ctx, "purchases.finance")
      ? PurchaseInvoice.aggregate<Billed>([
          { $match: { ...matches(s, r, "invoiceDate"), status: "confirmed" } },
          { $unwind: "$lines" },
          ...line,
          { $group: { _id: id("invoiceDate"), pairs: sumOf("lines.quantity"), taxable: sumOf("lines.taxablePaise"), gst: { $sum: { $add: ["$lines.cgstPaise", "$lines.sgstPaise", "$lines.igstPaise"] } }, total: sumOf("lines.totalPaise") } },
          { $project: { _id: 0, key: "$_id", pairs: 1, taxable: 1, gst: 1, total: 1 } },
        ])
      : [],
    can(s.ctx, "purchases.finance")
      ? PurchaseReturn.aggregate<{ key: string; pairs: number; paise: number }>([{ $match: { ...matches(s, r, "date"), status: "posted" } }, { $unwind: "$lines" }, ...line, { $group: { _id: id("date"), pairs: sumOf("lines.quantity"), paise: sumOf("lines.valuePaise") } }, { $project: { _id: 0, key: "$_id", pairs: 1, paise: 1 } }])
      : [],
  ]);
  return { got, billed, back };
}
type Bought = Awaited<ReturnType<typeof bought>>;
const zero = { accepted: 0, rejected: 0, pairs: 0, taxable: 0, gst: 0, total: 0, backPairs: 0, back: 0 };
type Sums = typeof zero;

function roll(b: Bought, key: (k: string) => string) {
  const out = new Map<string, Sums>();
  const at = (k: string) => {
    const have = out.get(key(k)) ?? { ...zero };
    out.set(key(k), have);
    return have;
  };
  for (const g of b.got) {
    const x = at(g.key);
    x.accepted += g.accepted;
    x.rejected += g.rejected;
  }
  for (const g of b.billed) {
    const x = at(g.key);
    x.pairs += g.pairs;
    x.taxable += g.taxable;
    x.gst += g.gst;
    x.total += g.total;
  }
  for (const g of b.back) {
    const x = at(g.key);
    x.backPairs += g.pairs;
    x.back += g.paise;
  }
  return out;
}

export async function purchasesReport(s: ReportScope): Promise<Body> {
  const finance = can(s.ctx, "purchases.finance");
  const shopId = s.ctx.shop.id;
  const supplier = isId(s.filters.supplier) ? { supplierId: oid(s.filters.supplier!) } : {};
  const paidIn = async (r: Range) => (await SupplierPayment.aggregate<{ n: number }>([{ $match: { shopId, status: "posted", date: { $gte: r.from, $lte: r.to }, ...supplier } }, { $group: { _id: null, n: { $sum: "$amountPaise" } } }]))[0]?.n ?? 0;
  const showPaid = finance && s.wholeShop && !s.products;
  const [[now, before], orders, paid] = await Promise.all([
    withPrevious(s, async (r) => roll(await bought(s, r, "all"), () => "all").get("all") ?? zero),
    PurchaseOrder.aggregate<{ _id: string; n: number }>([{ $match: { ...matches(s, s.period, "orderDate"), ...(s.products ? { "lines.productId": { $in: s.products } } : {}) } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    showPaid ? withPrevious(s, paidIn) : null,
  ]);
  const count = (...k: string[]) => orders.filter((o) => k.includes(o._id)).reduce((n, o) => n + o.n, 0);
  const m = (key: string, label: string, type: Metric["type"], get: (x: Sums) => number | null, help: string, better?: Metric["better"]): Metric => ({ key, label, type, value: get(now), previous: before ? get(before) : undefined, help, better });
  const metrics: Metric[] = [
    ...(finance ? [m("value", "Purchases before GST", "money", (x) => x.taxable, "Goods on confirmed supplier invoices dated in this period. Freight and other charges are not included.")] : []),
    m("accepted", "Pairs received", "int", (x) => x.accepted, "Pairs accepted into stock from deliveries in this period."),
    m("rejected", "Pairs rejected", "int", (x) => x.rejected, "Pairs refused when the goods arrived.", "down"),
    ...(finance ? [m("back", "Returned to suppliers", "money", (x) => x.back, "Invoiced value of goods sent back, GST included.", "down")] : []),
    { key: "orders", label: "Orders made", type: "int", value: count("ordered", "partial", "received"), help: "Purchase orders dated in this period, without drafts and cancelled ones." },
    { key: "open", label: "Still to arrive", type: "int", value: count("ordered", "partial"), help: "Of those orders, the ones not fully received yet." },
    ...(paid ? [{ key: "paid", label: "Paid to suppliers", type: "money", value: paid[0], previous: paid[1] ?? undefined, help: "Payments recorded in this period, for old and new invoices alike. Not a running cost." } as Metric] : []),
  ];
  const notes = [
    "Goods received count on the day they arrived; invoices on the invoice date. The two may fall in different periods.",
    ...(finance ? ["Buying stock is not an expense in Profit and loss: goods become a cost when they are sold."] : ["Costs are shown to the shop owner only."]),
  ];

  if (s.view === "orders") {
    const match = { ...matches(s, s.period, "orderDate"), ...(s.products ? { "lines.productId": { $in: s.products } } : {}) };
    const [total, rows] = await Promise.all([PurchaseOrder.countDocuments(match), PurchaseOrder.find(match).select("number orderDate expectedDate branchName supplierName status lines.quantity lines.receivedQty lines.rejectedQty totals.totalPaise").sort({ orderDate: -1, createdAt: -1 }).skip(s.skip).limit(s.limit).lean()]);
    return {
      metrics,
      charts: orders.length ? [{ id: "status", kind: "share", type: "int", title: "Orders by status", items: ORDER_STATUSES.map((o) => ({ label: o.label, value: count(o.value) })).filter((o) => o.value), wide: true }] : [],
      tables: [
        {
          id: "orders",
          title: "Purchase orders",
          columns: [
            { key: "number", label: "Order", type: "code" },
            { key: "date", label: "Ordered", type: "date" },
            { key: "expected", label: "Expected", type: "date" },
            { key: "supplier", label: "Supplier", type: "text" },
            { key: "branch", label: "Branch", type: "text" },
            { key: "ordered", label: "Pairs ordered", type: "int" },
            { key: "received", label: "Received", type: "int" },
            { key: "pending", label: "Still to come", type: "int" },
            ...(finance ? [{ key: "total", label: "Order total", type: "money" } as Column] : []),
            { key: "status", label: "Status", type: "text" },
          ],
          rows: rows.map((o) => {
            const ordered = o.lines.reduce((n, l) => n + l.quantity, 0);
            const received = o.lines.reduce((n, l) => n + l.receivedQty, 0);
            return { key: String(o._id), href: `/w/${s.ctx.shop.slug}/purchases/orders/${o._id}`, cells: { number: o.number, date: o.orderDate, expected: o.expectedDate || null, supplier: o.supplierName, branch: o.branchName, ordered, received, pending: ["ordered", "partial"].includes(o.status) ? Math.max(0, ordered - received) : 0, ...(finance ? { total: o.totals.totalPaise } : {}), status: labelOf(ORDER_STATUSES, o.status) } };
          }),
          total,
          totals: null,
          empty: "No purchase orders in this period.",
        },
      ],
      warnings: [],
      notes,
    };
  }

  if (s.view === "invoices") {
    const match = { ...matches(s, s.period, "invoiceDate"), ...(s.products ? { "lines.productId": { $in: s.products } } : {}) };
    const [total, rows] = await Promise.all([PurchaseInvoice.countDocuments(match), PurchaseInvoice.find(match).select("-lines").sort({ invoiceDate: -1, createdAt: -1 }).skip(s.skip).limit(s.limit).lean()]);
    return {
      metrics,
      charts: [],
      tables: [
        {
          id: "invoices",
          title: "Supplier invoices",
          columns: [
            { key: "number", label: "Record", type: "code" },
            { key: "bill", label: "Supplier's invoice", type: "code" },
            { key: "date", label: "Date", type: "date" },
            { key: "due", label: "Due", type: "date" },
            { key: "supplier", label: "Supplier", type: "text" },
            { key: "total", label: "Total", type: "money" },
            { key: "paid", label: "Paid", type: "money" },
            { key: "credited", label: "Returned", type: "money" },
            { key: "open", label: "Outstanding", type: "money" },
            { key: "status", label: "Status", type: "text" },
          ],
          rows: rows.map((i) => ({ key: String(i._id), href: `/w/${s.ctx.shop.slug}/purchases/invoices/${i._id}`, cells: { number: i.number, bill: i.supplierInvoiceNo, date: i.invoiceDate, due: i.dueDate || null, supplier: i.supplierName, total: i.totalPaise, paid: i.paidPaise, credited: i.creditedPaise, open: i.status === "cancelled" ? 0 : i.outstandingPaise, status: i.status === "cancelled" ? "Cancelled" : i.outstandingPaise <= 0 ? "Paid" : i.dueDate && i.dueDate < s.today ? "Overdue" : i.paidPaise || i.creditedPaise ? "Part paid" : "Unpaid" } })),
          total,
          totals: null,
          empty: "No supplier invoices in this period.",
        },
      ],
      warnings: [],
      notes: [...notes, "Paid and outstanding are as they are now."],
    };
  }

  if (s.view === "prices") return { metrics, charts: [], ...(await costHistory(s)), warnings: [], notes };

  const by = s.view === "time" ? "date" : s.view === "branch" ? "branch" : "product";
  const raw = await bought(s, s.period, by);
  const products = by === "product" ? await productsById(s.ctx, s.products) : null;
  const named = s.view === "category" || s.view === "brand" ? await namesOf(s.ctx, s.view) : null;
  const branch = new Map(s.branches.map((b) => [b.id, b.name]));
  const rolled = roll(raw, (k) => (s.view === "time" ? stepOf(k, s.grain) : s.view === "category" ? (products!.get(k)?.categoryId ?? "") : s.view === "brand" ? (products!.get(k)?.brandId ?? "") : k));
  const rows = (s.view === "time" ? stepsIn(s.period, s.grain).map((k) => [k, rolled.get(k) ?? zero] as const) : [...rolled].sort((a, b) => b[1].taxable - a[1].taxable || b[1].accepted - a[1].accepted)).map(([k, v]) => ({
    k,
    v,
    label: s.view === "time" ? stepLabel(k, s.grain) : s.view === "branch" ? (branch.get(k) ?? "") : named ? named(k) : (products!.get(k)?.name ?? "Removed product"),
  }));
  const shown = rows.slice(0, 10).filter((r) => (finance ? r.v.taxable : r.v.accepted) > 0);
  const noun = { time: "Period", product: "Product", category: "Category", brand: "Brand", branch: "Branch" }[s.view]!;
  return {
    metrics,
    charts:
      s.view === "time"
        ? [{ id: "trend", kind: "columns", type: finance ? "money" : "int", title: finance ? "Purchases before GST" : "Pairs received", labels: rows.map((r) => r.label), ticks: rows.map((r) => stepTick(r.k, s.grain)), series: [{ name: finance ? "Purchases" : "Pairs received", values: rows.map((r) => (finance ? r.v.taxable : r.v.accepted)) }], wide: true }]
        : shown.length
          ? [{ id: "top", kind: "bars", type: finance ? "money" : "int", title: `${finance ? "Purchases" : "Pairs received"} by ${noun.toLowerCase()}`, items: shown.map((r) => ({ label: r.label, value: finance ? r.v.taxable : r.v.accepted })), wide: true }]
          : [],
    tables: [
      {
        id: "purchases",
        title: `Purchases by ${noun.toLowerCase()}`,
        columns: [
          { key: "name", label: noun, type: "text" },
          ...(s.view === "product" ? [{ key: "article", label: "Article", type: "code" } as Column] : []),
          { key: "accepted", label: "Pairs received", type: "int", sum: true },
          { key: "rejected", label: "Rejected", type: "int", sum: true },
          ...(finance
            ? ([
                { key: "pairs", label: "Pairs invoiced", type: "int", sum: true },
                { key: "taxable", label: "Before GST", type: "money", sum: true },
                { key: "gst", label: "GST", type: "money", sum: true },
                { key: "total", label: "Goods total", type: "money", sum: true },
                { key: "each", label: "Average cost of a pair", type: "money" },
                { key: "back", label: "Returned value", type: "money", sum: true },
              ] as Column[])
            : []),
        ],
        rows: rows.map((r) => ({ key: r.k || "none", href: s.view === "product" ? reportHref(s, "purchases", { product: r.k, view: can(s.ctx, "purchases.costs") ? "prices" : "orders" }) : undefined, cells: { name: r.label, article: products?.get(r.k)?.article ?? "", accepted: r.v.accepted, rejected: r.v.rejected, ...(finance ? { pairs: r.v.pairs, taxable: r.v.taxable, gst: r.v.gst, total: r.v.total, each: average(r.v.taxable, r.v.pairs), back: r.v.back } : {}) } })),
        empty: "Nothing was received or invoiced in this period.",
      },
    ],
    warnings: [],
    notes,
  };
}

/** Each size's invoiced cost against the invoice before it. */
async function costHistory(s: ReportScope): Promise<Pick<Body, "tables">> {
  const rows = await PurchaseInvoice.aggregate<{ _id: { v: Types.ObjectId }; name: string; detail: string; sku: string; list: { d: string; n: string; s: string; c: number }[] }>(
    [
      { $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, status: "confirmed", invoiceDate: { $lte: s.period.to }, ...(isId(s.filters.supplier) ? { supplierId: oid(s.filters.supplier!) } : {}), ...(s.products ? { "lines.productId": { $in: s.products } } : {}) } },
      { $sort: { invoiceDate: 1, createdAt: 1 } },
      { $unwind: "$lines" },
      { $match: { "lines.quantity": { $gt: 0 }, ...(s.products ? { "lines.productId": { $in: s.products } } : {}) } },
      { $group: { _id: { v: "$lines.variantId" }, name: { $last: "$lines.productName" }, detail: { $last: { $concat: ["$lines.articleNumber", ", ", "$lines.colour", ", size ", "$lines.size"] } }, sku: { $last: "$lines.sku" }, list: { $push: { d: "$invoiceDate", n: "$number", s: "$supplierName", c: { $divide: ["$lines.taxablePaise", "$lines.quantity"] } } } } },
    ],
    { allowDiskUse: true },
  );
  const out = rows.flatMap((r) => {
    // Every invoice in the period, next to the one before it, however old.
    const list = r.list.map((x, i) => ({ ...x, before: r.list[i - 1] ?? null })).filter((x) => x.d >= s.period.from);
    return list.map((x, i) => ({ key: `${r._id.v}-${x.n}-${i}`, x, r, diff: x.before ? Math.round(x.c) - Math.round(x.before.c) : null }));
  });
  out.sort((a, b) => Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0) || b.x.d.localeCompare(a.x.d));
  return {
    tables: [
      {
        id: "prices",
        title: "Cost of a pair, invoice by invoice",
        note: "Before GST and after discounts, compared with the invoice before it. Largest changes first.",
        columns: [
          { key: "name", label: "Product", type: "text" },
          { key: "detail", label: "Size and colour", type: "text" },
          { key: "date", label: "Date", type: "date" },
          { key: "invoice", label: "Invoice", type: "code" },
          { key: "supplier", label: "Supplier", type: "text" },
          { key: "cost", label: "Cost", type: "money" },
          { key: "before", label: "Cost before", type: "money" },
          { key: "diff", label: "Change", type: "money" },
          { key: "rate", label: "Change %", type: "pct" },
        ],
        rows: out.map(({ key, x, r, diff }) => ({ key, cells: { name: r.name, detail: r.detail, date: x.d, invoice: x.n, supplier: x.s, cost: Math.round(x.c), before: x.before ? Math.round(x.before.c) : null, diff, rate: x.before && x.before.c ? round2(((x.c - x.before.c) / x.before.c) * 100) : null } })),
        totals: null,
        empty: "No invoiced goods in this period.",
      },
    ],
  };
}

// --- Suppliers ---------------------------------------------------------------------

const AGE = [
  { key: "current", label: "Not yet due", upTo: 0 },
  { key: "d30", label: "1 to 30 days late", upTo: 30 },
  { key: "d60", label: "31 to 60 days late", upTo: 60 },
  { key: "d90", label: "61 to 90 days late", upTo: 90 },
  { key: "over", label: "Over 90 days late", upTo: Infinity },
] as const;

export async function suppliersReport(s: ReportScope): Promise<Body> {
  const shopId = s.ctx.shop.id;
  const range = { $gte: s.period.from, $lte: s.period.to };
  const [suppliers, balance, open, payCredit, returnCredit, account, used] = await Promise.all([
    Supplier.find({ shopId }).select("name status archivedAt").lean(),
    supplierBalances(shopId),
    PurchaseInvoice.find({ shopId, status: "confirmed", outstandingPaise: { $gt: 0 } }).select("supplierId dueDate outstandingPaise").lean(),
    SupplierPayment.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, status: "posted", unallocatedPaise: { $gt: 0 } } }, { $group: { _id: "$supplierId", n: { $sum: "$unallocatedPaise" } } }]),
    PurchaseReturn.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, status: "posted", unallocatedPaise: { $gt: 0 } } }, { $group: { _id: "$supplierId", n: { $sum: "$unallocatedPaise" } } }]),
    SupplierLedgerEntry.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, type: { $in: ["opening", "adjustment", "credit_note"] } } }, { $group: { _id: "$supplierId", n: { $sum: "$amountPaise" } } }]),
    SupplierAllocation.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, $or: [{ targetType: "account" }, { sourceType: "account" }] } }, { $group: { _id: "$supplierId", n: { $sum: { $cond: [{ $eq: ["$sourceType", "account"] }, "$amountPaise", { $multiply: ["$amountPaise", -1] }] } } } }]),
  ]);
  const at = (rows: { _id: Types.ObjectId; n: number }[], id: string) => rows.find((r) => String(r._id) === id)?.n ?? 0;
  const late = (due: string) => Math.round((Date.parse(s.today) - Date.parse(due)) / 864e5);
  const rows = suppliers.map((x) => {
    const id = String(x._id);
    const mine = open.filter((i) => String(i.supplierId) === id);
    const buckets = Object.fromEntries(AGE.map((b) => [b.key, 0])) as Record<(typeof AGE)[number]["key"], number>;
    let undated = 0;
    for (const i of mine) {
      if (!i.dueDate) undated += i.outstandingPaise;
      else buckets[AGE.find((b) => late(i.dueDate) <= b.upTo)!.key] += i.outstandingPaise;
    }
    // Opening balances and adjustments have no due date of their own.
    const own = at(account, id) + at(used, id);
    undated += Math.max(0, own);
    const credit = at(payCredit, id) + at(returnCredit, id) + Math.max(0, -own);
    const next = mine.filter((i) => i.dueDate >= s.today).map((i) => i.dueDate).sort()[0] ?? null;
    return { id, name: x.name, balance: balance.byId.get(id) ?? 0, buckets, undated, credit, next };
  });
  const all = (get: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + get(r), 0);
  const overdue = all((r) => r.buckets.d30 + r.buckets.d60 + r.buckets.d90 + r.buckets.over);
  const metrics: Metric[] = [
    { key: "owed", label: "To pay suppliers", type: "money", value: balance.owed, help: "The sum of what the ledger says is owed to each supplier now." },
    { key: "overdue", label: "Overdue", type: "money", value: overdue, help: "Unpaid invoices whose due date has passed.", better: "down" },
    { key: "advance", label: "Advances and credit", type: "money", value: all((r) => r.credit), help: "Payments and return credits not yet used against an invoice." },
  ];
  const slug = s.ctx.shop.slug;
  if (s.view === "ageing") {
    const list = rows.filter((r) => r.balance || r.credit || r.undated || Object.values(r.buckets).some(Boolean)).sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
    const off = list.filter((r) => Object.values(r.buckets).reduce((n, v) => n + v, 0) + r.undated - r.credit !== r.balance);
    return {
      metrics,
      charts: [
        ...(list.length ? [{ id: "due", kind: "columns" as const, type: "money" as const, title: "What is owed, by due date", labels: [...AGE.map((b) => b.label), "No due date"], ticks: ["Not due", "1 to 30", "31 to 60", "61 to 90", "Over 90", "No date"], series: [{ name: "Outstanding", values: [...AGE.map((b) => all((r) => r.buckets[b.key])), all((r) => r.undated)] }] }] : []),
        ...(list.some((r) => r.balance > 0) ? [{ id: "top", kind: "bars" as const, type: "money" as const, title: "Largest balances", items: list.filter((r) => r.balance > 0).slice(0, 8).map((r) => ({ label: r.name, value: r.balance })) }] : []),
      ],
      tables: [
        {
          id: "ageing",
          title: "What is owed to each supplier",
          columns: [
            { key: "name", label: "Supplier", type: "text" },
            ...AGE.map((b) => ({ key: b.key, label: b.label, type: "money", sum: true }) as Column),
            { key: "undated", label: "No due date", type: "money", sum: true },
            { key: "credit", label: "Less advances and credit", type: "money", sum: true },
            { key: "balance", label: "Ledger balance", type: "money", sum: true },
            { key: "next", label: "Next due", type: "date" },
          ],
          rows: list.map((r) => ({ key: r.id, href: `/w/${slug}/suppliers/${r.id}/ledger`, cells: { name: r.name, ...r.buckets, undated: r.undated, credit: r.credit, balance: r.balance, next: r.next } })),
          empty: "Nothing is owed to any supplier.",
        },
      ],
      warnings: off.length ? [`For ${off.map((r) => r.name).join(", ")}, unpaid invoices and the ledger balance do not agree. The ledger balance is the right one.`] : [],
      notes: ["Balances are as they are now, for the whole shop; the period does not apply to them. The supplier ledger is the authority.", "Lateness is counted from the due date on each invoice. Opening balances have no due date, so they are listed apart and not called overdue.", "A negative balance means the supplier holds your money."],
    };
  }

  const [orders, got, invoices, paid, back] = await Promise.all([
    PurchaseOrder.aggregate<{ _id: Types.ObjectId; orders: number; open: number; ordered: number; received: number }>([
      { $match: { shopId, status: { $in: ["ordered", "partial", "received"] }, orderDate: range } },
      { $set: { ordered: { $sum: "$lines.quantity" }, received: { $sum: "$lines.receivedQty" } } },
      { $group: { _id: "$supplierId", orders: { $sum: 1 }, open: { $sum: { $cond: [{ $eq: ["$status", "received"] }, 0, 1] } }, ordered: { $sum: "$ordered" }, received: { $sum: "$received" } } },
    ]),
    GoodsReceipt.aggregate<{ _id: Types.ObjectId; accepted: number; rejected: number; timed: number; days: number; dated: number; onTime: number }>([
      { $match: { shopId, status: "posted", receivedDate: range } },
      { $lookup: { from: PurchaseOrder.collection.name, localField: "orderId", foreignField: "_id", as: "order", pipeline: [{ $project: { orderDate: 1, expectedDate: 1 } }] } },
      { $set: { accepted: { $sum: "$lines.acceptedQty" }, rejected: { $sum: "$lines.rejectedQty" }, from: { $first: "$order.orderDate" }, expected: { $ifNull: [{ $first: "$order.expectedDate" }, ""] } } },
      {
        $group: {
          _id: "$supplierId",
          accepted: { $sum: "$accepted" },
          rejected: { $sum: "$rejected" },
          timed: { $sum: { $cond: [{ $and: ["$from", { $lte: ["$from", "$receivedDate"] }] }, 1, 0] } },
          days: { $sum: { $cond: [{ $and: ["$from", { $lte: ["$from", "$receivedDate"] }] }, { $dateDiff: { startDate: { $dateFromString: { dateString: "$from", onError: null } }, endDate: { $dateFromString: { dateString: "$receivedDate", onError: null } }, unit: "day" } }, 0] } },
          dated: { $sum: { $cond: [{ $gt: ["$expected", ""] }, 1, 0] } },
          onTime: { $sum: { $cond: [{ $and: [{ $gt: ["$expected", ""] }, { $lte: ["$receivedDate", "$expected"] }] }, 1, 0] } },
        },
      },
    ]),
    PurchaseInvoice.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, status: "confirmed", invoiceDate: range } }, { $group: { _id: "$supplierId", n: { $sum: "$totalPaise" } } }]),
    SupplierPayment.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, status: "posted", date: range } }, { $group: { _id: "$supplierId", n: { $sum: "$amountPaise" } } }]),
    PurchaseReturn.aggregate<{ _id: Types.ObjectId; n: number; paise: number; bad: number }>([
      { $match: { shopId, status: "posted", date: range } },
      { $unwind: "$lines" },
      { $group: { _id: "$supplierId", n: { $sum: "$lines.quantity" }, paise: { $sum: "$lines.valuePaise" }, bad: { $sum: { $cond: [{ $in: ["$lines.condition", ["damaged", "defective"]] }, "$lines.quantity", 0] } } } },
    ]),
  ]);
  const list = rows
    .map((r) => {
      const find = <T extends { _id: Types.ObjectId }>(x: T[]) => x.find((y) => String(y._id) === r.id);
      return { r, o: find(orders), g: find(got), i: find(invoices), p: find(paid), b: find(back) };
    })
    .filter((x) => x.o || x.g || x.i || x.p || x.b)
    .sort((a, b) => (b.i?.n ?? 0) - (a.i?.n ?? 0) || a.r.name.localeCompare(b.r.name));
  return {
    metrics,
    charts: list.some((x) => x.i) ? [{ id: "purchases", kind: "bars", type: "money", title: "Purchases by supplier", note: "Invoice totals, GST and charges included", items: list.filter((x) => x.i).slice(0, 10).map((x) => ({ label: x.r.name, value: x.i!.n })), wide: true }] : [],
    tables: [
      {
        id: "performance",
        title: "How each supplier delivers",
        note: rangeLabel(s.period),
        columns: [
          { key: "name", label: "Supplier", type: "text" },
          { key: "invoiced", label: "Invoiced", type: "money", sum: true },
          { key: "paid", label: "Paid", type: "money", sum: true },
          { key: "orders", label: "Orders", type: "int", sum: true },
          { key: "open", label: "Still open", type: "int", sum: true },
          { key: "filled", label: "Order filled", type: "pct" },
          { key: "received", label: "Pairs received", type: "int", sum: true },
          { key: "rejected", label: "Rejected", type: "int", sum: true },
          { key: "back", label: "Pairs returned", type: "int", sum: true },
          { key: "bad", label: "Damaged or defective", type: "int", sum: true },
          { key: "rate", label: "Return rate", type: "pct" },
          { key: "lead", label: "Days to deliver", type: "decimal" },
          { key: "timely", label: "On time", type: "pct" },
        ],
        rows: list.map(({ r, o, g, i, p, b }) => ({ key: r.id, href: `/w/${slug}/suppliers/${r.id}`, cells: { name: r.name, invoiced: i?.n ?? 0, paid: p?.n ?? 0, orders: o?.orders ?? 0, open: o?.open ?? 0, filled: o ? pct(o.received, o.ordered) : null, received: g?.accepted ?? 0, rejected: g?.rejected ?? 0, back: b?.n ?? 0, bad: b?.bad ?? 0, rate: g ? pct(b?.n ?? 0, g.accepted) : null, lead: g?.timed ? round2(g.days / g.timed) : null, timely: g?.dated ? pct(g.onTime, g.dated) : null } })),
        empty: "No orders, deliveries or payments in this period.",
      },
    ],
    warnings: [],
    notes: ["Days to deliver runs from the order date to each delivery of that order. Goods received without an order are left out, and a dash means there was nothing to measure.", "On time counts only orders that had an expected date.", "Order filled is pairs accepted so far out of pairs ordered, for orders made in this period; orders still open pull it down."],
  };
}
