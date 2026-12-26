import "server-only";
import type { Types } from "mongoose";
import { EXPENSE_METHODS, EXPENSE_STATUSES } from "@/lib/expenses/constants";
import { expenseMatch, maySeeSalaries, mayViewExpenses } from "@/lib/expenses/expenses";
import { can } from "@/lib/rbac/context";
import { DOCUMENT_LABELS, RETURN_KINDS, labelIn } from "@/lib/sales/constants";
import { Expense } from "@/models/Expense";
import { PurchaseInvoice, PurchaseReturn, SupplierPayment } from "@/models/Purchasing";
import { CashEntry, Sale, SalesReturn } from "@/models/Sales";
import { stepLabel, stepOf, stepTick, stepsIn, grainFor, type Range } from "./period";
import { withPrevious, type Body } from "./sales";
import type { ReportScope } from "./scope";
import { pct, type Column, type Metric, type Row } from "./types";

const inRange = (r: Range) => ({ $gte: r.from, $lte: r.to });

// --- Expenses ----------------------------------------------------------------------

/** Expenses of the chosen branches; those of the whole shop only when every branch is included. */
const expenseWhere = (s: ReportScope, r: Range) => ({ $and: [expenseMatch(s.ctx, {}), { date: inRange(r) }, ...(s.wholeShop ? [] : [{ branchId: { $in: s.branchIds } }])] });

/** What a profit takes off: approved running costs. Lasting purchases and undecided expenses are told apart. */
export async function expenseTotal(s: ReportScope, r: Range) {
  const rows = await Expense.aggregate<{ _id: { d: string; b: Types.ObjectId | null; k: string; s: string }; n: number }>([
    { $match: { ...expenseWhere(s, r), status: { $in: ["approved", "pending"] } } },
    { $group: { _id: { d: "$date", b: "$branchId", k: "$kind", s: "$status" }, n: { $sum: "$amountPaise" } } },
  ]);
  const sum = (test: (x: (typeof rows)[number]["_id"]) => boolean) => rows.filter((x) => test(x._id)).reduce((n, x) => n + x.n, 0);
  const running = rows.filter((x) => x._id.k === "operating" && x._id.s === "approved");
  const byDate = new Map<string, number>();
  const byBranch = new Map<string, number>();
  for (const x of running) {
    byDate.set(x._id.d, (byDate.get(x._id.d) ?? 0) + x.n);
    if (x._id.b) byBranch.set(String(x._id.b), (byBranch.get(String(x._id.b)) ?? 0) + x.n);
  }
  return {
    operating: running.reduce((n, x) => n + x.n, 0),
    capital: sum((k) => k.k === "capital" && k.s === "approved"),
    pending: sum((k) => k.s === "pending"),
    byDate: [...byDate].sort((a, b) => a[0].localeCompare(b[0])),
    byBranch,
    shopWide: sum((k) => k.k === "operating" && k.s === "approved" && !k.b),
  };
}

export async function expensesReport(s: ReportScope): Promise<Body> {
  const [t, p] = await withPrevious(s, (r) => expenseTotal(s, r));
  const m = (key: string, label: string, get: (x: typeof t) => number, help: string, better?: Metric["better"]): Metric => ({ key, label, type: "money", value: get(t), previous: p ? get(p) : undefined, help, better });
  const metrics = [
    m("operating", "Running costs", (x) => x.operating, "Approved expenses for running the shop, by the date they were spent.", "down"),
    m("capital", "Lasting purchases", (x) => x.capital, "Furniture, equipment and fittings. Kept out of operating profit."),
    m("pending", "Waiting for approval", (x) => x.pending, "Recorded but not approved. Counted nowhere else.", "down"),
  ];
  const warnings = maySeeSalaries(s.ctx) ? [] : ["Salaries and other private expenses are not included."];
  const notes = ["Cancelled and unapproved expenses are left out of every total.", "Goods bought for sale and payments to suppliers are not expenses. They are under Purchases, and reach profit as cost of goods when sold.", ...(s.wholeShop ? [] : ["Only expenses recorded for this branch are shown, not those of the whole shop."])];
  const where = expenseWhere(s, s.period);
  if (s.view === "list") {
    const [total, rows] = await Promise.all([Expense.countDocuments(where), Expense.find(where).select("-history").sort({ date: -1, createdAt: -1 }).skip(s.skip).limit(s.limit).lean()]);
    return {
      metrics,
      charts: [],
      tables: [
        {
          id: "expenses",
          title: "All expenses",
          columns: [
            { key: "number", label: "Number", type: "code" },
            { key: "date", label: "Date", type: "date" },
            { key: "title", label: "What for", type: "text" },
            { key: "category", label: "Category", type: "text" },
            { key: "branch", label: "Branch", type: "text" },
            { key: "payee", label: "Paid to", type: "text" },
            { key: "method", label: "Paid by", type: "text" },
            { key: "amount", label: "Amount", type: "money" },
            { key: "status", label: "Status", type: "text" },
            { key: "by", label: "Recorded by", type: "text" },
          ],
          rows: rows.map((e) => ({ key: String(e._id), href: `/w/${s.ctx.shop.slug}/expenses/${e._id}`, cells: { number: e.number, date: e.date, title: e.title, category: e.categoryName, branch: e.branchName, payee: e.payee, method: labelIn(EXPENSE_METHODS, e.method), amount: e.amountPaise, status: labelIn(EXPENSE_STATUSES, e.status), by: e.createdByName } })),
          total,
          totals: null,
          empty: "No expenses in this period.",
        },
      ],
      warnings,
      notes,
    };
  }
  const id = { category: { $toString: "$categoryId" }, month: { $substrBytes: ["$date", 0, 7] }, branch: { $ifNull: [{ $toString: "$branchId" }, ""] }, method: "$method" }[s.view as "category"];
  const groups = await Expense.aggregate<{ _id: string; name: string; branch: string; n: number; running: number; capital: number }>([
    { $match: { ...where, status: "approved" } },
    { $group: { _id: id, name: { $last: "$categoryName" }, branch: { $last: "$branchName" }, n: { $sum: 1 }, running: { $sum: { $cond: [{ $eq: ["$kind", "operating"] }, "$amountPaise", 0] } }, capital: { $sum: { $cond: [{ $eq: ["$kind", "capital"] }, "$amountPaise", 0] } } } },
  ]);
  const by = new Map(groups.map((g) => [g._id, g]));
  const months = stepsIn(s.period, "month");
  const rows = s.view === "month" ? months.map((d) => ({ key: d, label: stepLabel(d, "month"), ...pick(by.get(d.slice(0, 7))) })) : groups.map((g) => ({ key: g._id || "shop", label: s.view === "category" ? g.name : s.view === "method" ? labelIn(EXPENSE_METHODS, g._id) : g._id ? g.branch : "Whole shop", ...pick(g) })).sort((a, b) => b.running + b.capital - a.running - a.capital);
  const noun = { category: "Category", month: "Month", branch: "Branch", method: "Payment method" }[s.view]!;
  const shown = rows.filter((r) => r.running > 0);
  return {
    metrics,
    charts: !shown.length
      ? []
      : s.view === "month"
        ? [{ id: "months", kind: "columns", type: "money", title: "Running costs by month", labels: rows.map((r) => r.label), ticks: months.map((d) => stepTick(d, "month")), series: [{ name: "Running costs", values: rows.map((r) => r.running) }], wide: true }]
        : [{ id: "split", kind: "bars", type: "money", title: `Running costs by ${noun.toLowerCase()}`, items: shown.slice(0, 12).map((r) => ({ label: r.label, value: r.running })), wide: true }],
    tables: [
      {
        id: "expenses",
        title: `Expenses by ${noun.toLowerCase()}`,
        columns: [{ key: "name", label: noun, type: "text" }, { key: "n", label: "Expenses", type: "int", sum: true }, { key: "running", label: "Running costs", type: "money", sum: true }, { key: "share", label: "Share of running costs", type: "pct" }, { key: "capital", label: "Lasting purchases", type: "money", sum: true }],
        rows: rows.map((r) => ({ key: r.key, cells: { name: r.label, n: r.n, running: r.running, share: pct(r.running, t.operating), capital: r.capital } })),
        empty: "No approved expenses in this period.",
      },
    ],
    warnings,
    notes,
  };
}
const pick = (g?: { n: number; running: number; capital: number }) => ({ n: g?.n ?? 0, running: g?.running ?? 0, capital: g?.capital ?? 0 });

// --- Payments and daily cash ----------------------------------------------------------

const CARDS = new Set(["debit_card", "credit_card", "card"]);
const METHODS = [
  { key: "cash", label: "Cash" },
  { key: "upi", label: "UPI" },
  { key: "card", label: "Card" },
  { key: "bank", label: "Bank transfer" },
  { key: "cheque", label: "Cheque" },
  { key: "other", label: "Other" },
] as const;
const group = (m: string) => (CARDS.has(m) ? "card" : METHODS.some((x) => x.key === m) ? m : "other");

type Flow = { source: "sales" | "refund" | "expense" | "supplier" | "supplierRefund"; method: string; date: string; branch: string; who: string; name: string; n: number };

/** Every recorded movement of money the member may see. In is positive, out negative. */
async function flows(s: ReportScope, r: Range): Promise<Flow[]> {
  const shopId = s.ctx.shop.id;
  const supplier = s.wholeShop && can(s.ctx, "purchases.finance");
  type G = { _id: { m: string; d: string; b?: Types.ObjectId | null; w?: Types.ObjectId; i?: string }; name?: string; n: number };
  const [cash, spent, paid, back] = await Promise.all([
    CashEntry.aggregate<G>([{ $match: { shopId, branchId: { $in: s.branchIds }, date: inRange(r) } }, { $group: { _id: { m: "$method", d: "$date", b: "$branchId", w: "$recordedBy", i: "$direction" }, name: { $last: "$recordedByName" }, n: { $sum: "$amountPaise" } } }]),
    mayViewExpenses(s.ctx) ? Expense.aggregate<G>([{ $match: { ...expenseWhere(s, r), status: "approved" } }, { $group: { _id: { m: "$method", d: "$date", b: "$branchId" }, n: { $sum: "$amountPaise" } } }]) : [],
    supplier ? SupplierPayment.aggregate<G>([{ $match: { shopId, status: "posted", date: inRange(r) } }, { $group: { _id: { m: "$method", d: "$date" }, n: { $sum: "$amountPaise" } } }]) : [],
    supplier ? PurchaseReturn.aggregate<G>([{ $match: { shopId, status: "posted", "refunds.date": inRange(r) } }, { $unwind: "$refunds" }, { $match: { "refunds.date": inRange(r) } }, { $group: { _id: { m: "$refunds.method", d: "$refunds.date" }, n: { $sum: "$refunds.amountPaise" } } }]) : [],
  ]);
  const as = (source: Flow["source"] | null, sign: 1 | -1) => (g: G): Flow => {
    const from = source ?? (g._id.i === "in" ? "sales" : "refund");
    return { source: from, method: group(g._id.m), date: g._id.d, branch: g._id.b ? String(g._id.b) : "", who: g._id.w ? String(g._id.w) : "", name: g.name ?? "", n: (source ? sign : g._id.i === "in" ? 1 : -1) * g.n };
  };
  return [...cash.map(as(null, 1)), ...spent.map(as("expense", -1)), ...paid.map(as("supplier", -1)), ...back.map(as("supplierRefund", 1))];
}

export async function paymentsReport(s: ReportScope): Promise<Body> {
  const [[now, before], split] = await Promise.all([withPrevious(s, (r) => flows(s, r)), Sale.countDocuments({ shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, date: inRange(s.period), "payments.1": { $exists: true } })]);
  const expenses = mayViewExpenses(s.ctx);
  const supplier = s.wholeShop && can(s.ctx, "purchases.finance");
  const sum = (list: Flow[], test: (f: Flow) => boolean) => list.reduce((n, f) => (test(f) ? n + f.n : n), 0);
  const m = (key: string, label: string, test: (f: Flow) => boolean, help: string, sign = 1): Metric => ({ key, label, type: "money", value: sign * sum(now, test), previous: before ? sign * sum(before, test) : undefined, help });
  const metrics = [
    m("in", "Received from customers", (f) => f.source === "sales", "Money recorded as received on bills. Not the same as sales: exchange value is not money."),
    m("cash", "Of it in cash", (f) => f.source === "sales" && f.method === "cash", "Cash kept after giving change."),
    m("upi", "UPI", (f) => f.source === "sales" && f.method === "upi", "Confirmed by a person at the counter, not by the bank."),
    m("card", "Card", (f) => f.source === "sales" && f.method === "card", "Debit and credit cards, confirmed by a person."),
    m("refund", "Refunded to customers", (f) => f.source === "refund", "Money given back for returns, exchanges and cancelled bills.", -1),
    ...(expenses ? [m("spent", "Expenses paid", (f) => f.source === "expense", "Approved expenses, lasting purchases included.", -1)] : []),
    ...(supplier ? [m("suppliers", "Paid to suppliers", (f) => f.source === "supplier", "Payments recorded under Purchases, for old and new invoices.", -1)] : []),
    m("net", "Net recorded movement", () => true, "Everything received less everything paid out in this report."),
    m("netCash", "Net recorded cash", (f) => f.method === "cash", "Cash in less cash out, from records only. It is not the money in the drawer."),
  ];
  const parts: { key: Flow["source"]; label: string }[] = [
    { key: "sales", label: "From customers" },
    { key: "refund", label: "Refunds" },
    ...(expenses ? [{ key: "expense" as const, label: "Expenses" }] : []),
    ...(supplier ? [{ key: "supplier" as const, label: "To suppliers" }, { key: "supplierRefund" as const, label: "Back from suppliers" }] : []),
  ];
  const used = METHODS.filter((x) => now.some((f) => f.method === x.key));
  const received = sum(now, (f) => f.source === "sales");
  const branch = new Map(s.branches.map((b) => [b.id, b.name]));
  const mine = s.view === "cashier" ? now.filter((f) => f.who) : now;
  const keyOf = (f: Flow) => (s.view === "day" ? f.date : s.view === "branch" ? f.branch : f.who);
  const keys = [...new Set(mine.map(keyOf))].sort((a, b) => (s.view === "day" ? b.localeCompare(a) : sum(mine, (f) => keyOf(f) === b && f.source === "sales") - sum(mine, (f) => keyOf(f) === a && f.source === "sales")));
  const sources = s.view === "cashier" ? parts.slice(0, 2) : parts;
  const rows: Row[] = keys.map((k) => {
    const own = mine.filter((f) => keyOf(f) === k);
    return {
      key: k || "shop",
      cells: {
        name: s.view === "day" ? k : s.view === "branch" ? (branch.get(k) ?? "Whole shop") : own[0].name || "Not recorded",
        ...Object.fromEntries(METHODS.slice(0, 4).map((x) => [`m_${x.key}`, sum(own, (f) => f.source === "sales" && f.method === x.key)])),
        m_other: sum(own, (f) => f.source === "sales" && (f.method === "other" || f.method === "cheque")),
        ...Object.fromEntries(sources.map((x) => [x.key, sum(own, (f) => f.source === x.key)])),
        net: sum(own, () => true),
        cash: sum(own, (f) => f.method === "cash"),
      },
    };
  });
  const grain = grainFor(s.period);
  const steps = stepsIn(s.period, grain);
  const noun = { day: "Day", branch: "Branch", cashier: "Person" }[s.view]!;
  return {
    metrics,
    charts: received
      ? [
          { id: "methods", kind: "share", type: "money", title: "Received from customers, by method", items: used.map((x) => ({ label: x.label, value: sum(now, (f) => f.source === "sales" && f.method === x.key) })).filter((i) => i.value > 0) },
          ...(steps.length > 1 ? [{ id: "flow", kind: "columns" as const, type: "money" as const, title: "Money in and out", labels: steps.map((d) => stepLabel(d, grain)), ticks: steps.map((d) => stepTick(d, grain)), series: [{ name: "In", values: steps.map((d) => sum(now, (f) => f.n > 0 && stepOf(f.date, grain) === d)) }, { name: "Out", values: steps.map((d) => -sum(now, (f) => f.n < 0 && stepOf(f.date, grain) === d)) }] }] : []),
        ]
      : [],
    tables: [
      {
        id: "methods",
        title: "Money in and out by method",
        columns: [{ key: "name", label: "Method", type: "text" }, ...parts.map((x) => ({ key: x.key, label: x.label, type: "money", sum: true }) as Column), { key: "net", label: "Net", type: "money", sum: true }],
        rows: used.map((x) => ({ key: x.key, cells: { name: x.label, ...Object.fromEntries(parts.map((q) => [q.key, sum(now, (f) => f.method === x.key && f.source === q.key)])), net: sum(now, (f) => f.method === x.key) } })),
        empty: "No money was recorded in this period.",
      },
      {
        id: "detail",
        title: `By ${noun.toLowerCase()}`,
        note: "The method columns are what customers paid.",
        columns: [
          { key: "name", label: noun, type: s.view === "day" ? "date" : "text" },
          ...METHODS.slice(0, 4).map((x) => ({ key: `m_${x.key}`, label: x.label, type: "money", sum: true }) as Column),
          { key: "m_other", label: "Other", type: "money", sum: true },
          ...sources.slice(1).map((x) => ({ key: x.key, label: x.label, type: "money", sum: true }) as Column),
          { key: "net", label: "Net", type: "money", sum: true },
          { key: "cash", label: "Net cash", type: "money", sum: true },
        ],
        rows,
        empty: "No money was recorded in this period.",
      },
    ],
    warnings: [...(expenses ? [] : ["Expenses are not included, because you cannot see them."]), ...(expenses && !maySeeSalaries(s.ctx) ? ["Salaries and other private expenses are not included."] : [])],
    notes: [
      "This is a list of recorded money movements. It does not say how much is in the cash drawer, because opening cash, deposits and withdrawals are not recorded.",
      "UPI, card and bank payments were marked as received by a person. SoleSync does not check them with a bank.",
      ...(split ? [`${split} ${split === 1 ? "bill was" : "bills were"} paid in more than one way. Each part is under its own method.`] : []),
      ...(can(s.ctx, "purchases.finance") && !s.wholeShop ? ["Supplier payments belong to the whole shop, so they are shown only when all branches are chosen."] : []),
    ],
  };
}

// --- GST ---------------------------------------------------------------------------------

type Tax = { pairs: number; taxable: number; cgst: number; sgst: number; igst: number; value: number };
type TaxRow = Tax & { sign: 1 | -1; rate: number; hsn: string; doc: string; b2b: boolean; inter: boolean; large: boolean; pos: string; old: number };
/** A sale to an unregistered buyer in another state above this is listed bill by bill in GSTR-1. */
const LARGE_BILL = 1_00_000_00;
/** The 12% rate ended for footwear on this date. */
const NEW_RATES = "2025-09-22";

const billFacts = (b: string) => ({
  doc: `${b}documentType`,
  b2b: { $gt: [{ $ifNull: [`${b}customer.gstin`, ""] }, ""] },
  inter: { $eq: [`${b}supplyType`, "inter"] },
  large: { $gt: [`${b}totals.totalPaise`, LARGE_BILL] },
  pos: `${b}placeOfSupply`,
});
const withBill = [{ $lookup: { from: Sale.collection.name, localField: "saleId", foreignField: "_id", as: "bill", pipeline: [{ $project: { documentType: 1, "customer.gstin": 1, supplyType: 1, placeOfSupply: 1, "totals.totalPaise": 1 } }] } }, { $set: { bill: { $first: "$bill" } } }];

/** Bill and return lines by everything a GST summary groups on. */
async function taxRows(s: ReportScope): Promise<TaxRow[]> {
  const match = { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, date: inRange(s.period) };
  const make = (value: string, bill: string) => ({
    $group: {
      _id: { rate: "$lines.gstRate", hsn: "$lines.hsnCode", ...billFacts(bill) },
      pairs: { $sum: "$lines.quantity" },
      taxable: { $sum: "$lines.taxablePaise" },
      cgst: { $sum: "$lines.cgstPaise" },
      sgst: { $sum: "$lines.sgstPaise" },
      igst: { $sum: "$lines.igstPaise" },
      value: { $sum: value },
      old: { $sum: { $cond: [{ $gte: ["$date", NEW_RATES] }, "$lines.quantity", 0] } },
    },
  });
  type G = { _id: Omit<TaxRow, keyof Tax | "sign" | "old"> } & Tax & { old: number };
  const [out, back] = await Promise.all([Sale.aggregate<G>([{ $match: match }, { $unwind: "$lines" }, make("$lines.payablePaise", "$")], { allowDiskUse: true }), SalesReturn.aggregate<G>([{ $match: match }, ...withBill, { $unwind: "$lines" }, make("$lines.refundPaise", "$bill.")], { allowDiskUse: true })]);
  const flat = (sign: 1 | -1) => ({ _id, ...n }: G): TaxRow => ({ ..._id, hsn: _id.hsn ?? "", pos: _id.pos ?? "", ...n, sign });
  return [...out.map(flat(1)), ...back.map(flat(-1))];
}

const TAX_KEYS = ["pairs", "taxable", "cgst", "sgst", "igst", "value"] as const;
const net = (rows: TaxRow[]): Tax => Object.fromEntries(TAX_KEYS.map((k) => [k, rows.reduce((n, r) => n + r.sign * r[k], 0)])) as Tax;
const TAX_COLUMNS: Column[] = [
  { key: "taxable", label: "Taxable value", type: "money", sum: true },
  { key: "cgst", label: "CGST", type: "money", sum: true },
  { key: "sgst", label: "SGST", type: "money", sum: true },
  { key: "igst", label: "IGST", type: "money", sum: true },
  { key: "gst", label: "Total GST", type: "money", sum: true },
];
const taxCells = (t: Tax) => ({ taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, igst: t.igst, gst: t.cgst + t.sgst + t.igst });
function by(rows: TaxRow[], key: (r: TaxRow) => string) {
  const out = new Map<string, TaxRow[]>();
  for (const r of rows) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
  return [...out].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
}

/** Purchase tax as typed from supplier invoices, and the part of it on goods sent back. */
async function purchaseTax(s: ReportScope) {
  const shopId = s.ctx.shop.id;
  const where = { shopId, branchId: { $in: s.branchIds }, status: "confirmed" as const, invoiceDate: inRange(s.period) };
  const [[sum], returns] = await Promise.all([
    PurchaseInvoice.aggregate<{ n: number; taxable: number; cgst: number; sgst: number; igst: number; total: number }>([{ $match: where }, { $group: { _id: null, n: { $sum: 1 }, taxable: { $sum: { $add: ["$totals.taxablePaise", { $ifNull: ["$totals.chargesPaise", 0] }] } }, cgst: { $sum: "$totals.cgstPaise" }, sgst: { $sum: "$totals.sgstPaise" }, igst: { $sum: "$totals.igstPaise" }, total: { $sum: "$totalPaise" } } }]),
    PurchaseReturn.find({ shopId, branchId: { $in: s.branchIds }, status: "posted", date: inRange(s.period) }).select("number date supplierName invoiceId invoiceNumber creditNoteRef lines valuePaise").sort({ date: -1, createdAt: -1 }).limit(5000).lean(),
  ]);
  const invoices = new Map((await PurchaseInvoice.find({ shopId, _id: { $in: returns.map((r) => r.invoiceId).filter(Boolean) as Types.ObjectId[] } }).select("lines").lean()).map((i) => [String(i._id), i.lines]));
  const back = returns.map((r) => {
    const lines = r.invoiceId ? invoices.get(String(r.invoiceId)) : undefined;
    // A return keeps one value with GST in it; its tax is the same share as on the invoice.
    let gst: number | null = lines ? 0 : null;
    for (const l of r.lines) {
      const own = lines?.filter((x) => String(x.variantId) === String(l.variantId)) ?? [];
      const total = own.reduce((n, x) => n + x.totalPaise, 0);
      if (!own.length || !total) gst = l.valuePaise ? null : gst;
      else if (gst !== null) gst += Math.round((l.valuePaise * own.reduce((n, x) => n + x.cgstPaise + x.sgstPaise + x.igstPaise, 0)) / total);
      if (gst === null) break;
    }
    return { r, gst };
  });
  return { where, sum: sum ?? { n: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 }, back };
}

const DISCLAIMER = [
  "A working summary for you and your accountant. It is not a GST return, has not been checked against the GST portal, and SoleSync does not file anything or make e-invoices.",
  "A bill counts on its date; a return, exchange or cancelled bill is taken off on the day it happened, through its credit note.",
  "GST recorded on purchases is what was typed from supplier invoices. Whether it can be claimed as input tax credit depends on GST rules and is for your accountant to decide.",
];

export async function gstReport(s: ReportScope): Promise<Body> {
  const [rows, bought] = await Promise.all([taxRows(s), purchaseTax(s)]);
  const taxed = rows.filter((r) => r.doc === "tax_invoice");
  const plain = rows.filter((r) => r.doc !== "tax_invoice");
  const t = net(taxed);
  const money = (key: string, label: string, value: number, help: string): Metric => ({ key, label, type: "money", value, help });
  const input = bought.sum.cgst + bought.sum.sgst + bought.sum.igst;
  const metrics = [
    money("taxable", "Taxable sales", t.taxable, "Value of goods on tax invoices without GST, after credit notes."),
    money("cgst", "CGST", t.cgst, "Central GST charged, after credit notes."),
    money("sgst", "SGST", t.sgst, "State GST charged, after credit notes."),
    money("igst", "IGST", t.igst, "GST on sales to another state, after credit notes."),
    money("gst", "GST on sales", t.cgst + t.sgst + t.igst, "The three together."),
    money("input", "GST on purchases, as recorded", input, "From confirmed supplier invoices, freight and other charges included. Not the credit you can claim."),
    ...(plain.length ? [money("plain", "Sales without GST", net(plain).value, "Bills and bills of supply, made while the shop could not charge GST.")] : []),
  ];
  const live = taxed.filter((r) => r.sign === 1);
  const noHsn = live.filter((r) => !r.hsn).reduce((n, r) => n + r.pairs, 0);
  const shortHsn = live.filter((r) => r.hsn && r.hsn.length < 4).reduce((n, r) => n + r.pairs, 0);
  const oldRate = live.filter((r) => r.rate === 12).reduce((n, r) => n + r.old, 0);
  const count = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "pair was" : "pairs were"}`;
  const warnings = [
    ...(s.shop.gstStatus === "registered" || taxed.length ? [] : ["This shop is not set up as a regular GST business, so its bills carry no GST."]),
    ...(noHsn ? [`${count(noHsn)} billed without an HSN code. Tax invoices need at least 4 digits (6 when yearly turnover is above ₹5 crore). Add the code to the product.`] : []),
    ...(shortHsn ? [`${count(shortHsn)} billed with an HSN code shorter than 4 digits.`] : []),
    ...(oldRate ? [`${count(oldRate)} billed at 12% GST after 22 September 2025, when footwear moved to 5% (up to ₹2,500 a pair) and 18% (above it). Check the GST rate on those products with your accountant.`] : []),
  ];
  const done = (tables: Body["tables"], charts: Body["charts"] = [], notes: string[] = []): Body => ({ metrics, charts, tables, warnings, notes: [...notes, ...DISCLAIMER] });
  const match = { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, date: inRange(s.period) };
  const slug = s.ctx.shop.slug;

  if (s.view === "hsn") {
    const groups = by(taxed, (r) => `${r.b2b ? 0 : 1}|${r.hsn || "~"}|${r.rate}`);
    return done(
      [
        {
          id: "hsn",
          title: "Sales by HSN code",
          note: "Sales to registered and unregistered buyers are listed apart, as in table 12 of GSTR-1.",
          columns: [{ key: "hsn", label: "HSN code", type: "code" }, { key: "type", label: "Buyers", type: "text" }, { key: "unit", label: "Unit", type: "text" }, { key: "pairs", label: "Quantity", type: "int", sum: true }, { key: "rate", label: "GST rate", type: "pct" }, ...TAX_COLUMNS],
          rows: groups.map(([key, list]) => ({ key, cells: { hsn: list[0].hsn || "Not recorded", type: list[0].b2b ? "Registered (B2B)" : "Unregistered (B2C)", unit: "PRS", pairs: net(list).pairs, rate: list[0].rate, ...taxCells(net(list)) } })),
          empty: "No tax invoices in this period.",
        },
      ],
      [],
      ["Quantities and values are after credit notes. PRS is the unit code for pairs."],
    );
  }
  if (s.view === "b2b") {
    const kind = (r: TaxRow) => (r.b2b ? 0 : r.inter && r.large ? 1 : 2);
    const NAMES = ["Registered buyers (B2B)", "Unregistered, other state, bill above ₹1 lakh", "Other unregistered buyers (B2C)"];
    const groups = by(taxed, (r) => `${kind(r)}|${r.pos}|${r.rate}`);
    const totals = NAMES.map((label, i) => ({ label, value: net(taxed.filter((r) => kind(r) === i)).taxable })).filter((x) => x.value > 0);
    return done(
      [
        {
          id: "b2b",
          title: "Sales by kind of buyer",
          columns: [{ key: "type", label: "Buyers", type: "text" }, { key: "pos", label: "Place of supply", type: "text" }, { key: "rate", label: "GST rate", type: "pct" }, ...TAX_COLUMNS],
          rows: groups.map(([key, list]) => ({ key, cells: { type: NAMES[kind(list[0])], pos: list[0].pos || "Shop's own state", rate: list[0].rate, ...taxCells(net(list)) } })),
          empty: "No tax invoices in this period.",
        },
      ],
      totals.length ? [{ id: "buyers", kind: "share", type: "money", title: "Taxable value by kind of buyer", items: totals, wide: true }] : [],
      ["A buyer counts as registered when a GSTIN was on the bill. GSTINs are checked for form only, not with the GST portal."],
    );
  }
  if (s.view === "invoices") {
    const [total, list] = await Promise.all([Sale.countDocuments(match), Sale.find(match).select("number date documentType branchName customer.name customer.gstin placeOfSupply supplyType totals status").sort({ date: 1, number: 1 }).skip(s.skip).limit(s.limit).lean()]);
    return done(
      [
        {
          id: "invoices",
          title: "Invoice register",
          columns: [
            { key: "number", label: "Number", type: "code" },
            { key: "date", label: "Date", type: "date" },
            { key: "doc", label: "Document", type: "text" },
            { key: "branch", label: "Branch", type: "text" },
            { key: "customer", label: "Customer", type: "text" },
            { key: "gstin", label: "GSTIN", type: "code" },
            { key: "pos", label: "Place of supply", type: "text" },
            ...TAX_COLUMNS.map((c) => ({ ...c, sum: false })),
            { key: "round", label: "Rounding", type: "money" },
            { key: "total", label: "Invoice total", type: "money" },
            { key: "status", label: "Status", type: "text" },
          ],
          rows: list.map((d) => ({ key: String(d._id), href: `/w/${slug}/sales/${d._id}`, cells: { number: d.number, date: d.date, doc: DOCUMENT_LABELS[d.documentType], branch: d.branchName, customer: d.customer?.name || "Walk-in", gstin: d.customer?.gstin ?? "", pos: d.placeOfSupply, ...taxCells({ pairs: 0, value: 0, taxable: d.totals.taxablePaise, cgst: d.totals.cgstPaise, sgst: d.totals.sgstPaise, igst: d.totals.igstPaise }), round: d.totals.roundOffPaise, total: d.totals.totalPaise, status: d.status === "cancelled" ? "Cancelled" : "" } })),
          total,
          totals: null,
          empty: "No bills in this period.",
        },
      ],
      [],
      ["Every bill is listed at its first amount, cancelled ones included, so the numbers run without gaps. Credit notes are in their own list."],
    );
  }
  if (s.view === "credit") {
    const [total, list] = await Promise.all([SalesReturn.countDocuments(match), SalesReturn.aggregate<{ _id: Types.ObjectId; number: string; date: string; kind: string; saleNumber: string; saleDate: string; customerName: string; totals: { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; refundPaise: number }; bill?: { documentType: string; customer?: { gstin?: string } } }>([{ $match: match }, { $sort: { date: 1, number: 1 } }, { $skip: s.skip }, { $limit: s.limit }, ...withBill, { $project: { lines: 0, refunds: 0 } }])]);
    return done([
      {
        id: "credit",
        title: "Credit notes",
        columns: [
          { key: "number", label: "Number", type: "code" },
          { key: "date", label: "Date", type: "date" },
          { key: "kind", label: "Reason", type: "text" },
          { key: "bill", label: "Against bill", type: "code" },
          { key: "billDate", label: "Bill date", type: "date" },
          { key: "customer", label: "Customer", type: "text" },
          { key: "gstin", label: "GSTIN", type: "code" },
          ...TAX_COLUMNS.map((c) => ({ ...c, sum: false })),
          { key: "total", label: "Credit total", type: "money" },
        ],
        rows: list.map((d) => ({ key: String(d._id), href: `/w/${slug}/returns/${d._id}`, cells: { number: d.number, date: d.date, kind: labelIn(RETURN_KINDS, d.kind), bill: d.saleNumber, billDate: d.saleDate, customer: d.customerName || "Walk-in", gstin: d.bill?.customer?.gstin ?? "", ...taxCells({ pairs: 0, value: 0, taxable: d.totals.taxablePaise, cgst: d.totals.cgstPaise, sgst: d.totals.sgstPaise, igst: d.totals.igstPaise }), total: d.totals.refundPaise } })),
        total,
        totals: null,
        empty: "No credit notes in this period.",
      },
    ]);
  }
  if (s.view === "purchases") {
    const [total, list] = await Promise.all([PurchaseInvoice.countDocuments(bought.where), PurchaseInvoice.find(bought.where).select("number supplierInvoiceNo supplierName supplierGstin invoiceDate totals totalPaise").sort({ invoiceDate: 1, number: 1 }).skip(s.skip).limit(s.limit).lean()]);
    const unknown = bought.back.filter((b) => b.gst === null).length;
    const b = bought.sum;
    return done(
      [
        {
          id: "purchases",
          title: "Supplier invoices",
          columns: [{ key: "bill", label: "Supplier's invoice", type: "code" }, { key: "date", label: "Date", type: "date" }, { key: "supplier", label: "Supplier", type: "text" }, { key: "gstin", label: "GSTIN", type: "code" }, ...TAX_COLUMNS, { key: "total", label: "Invoice total", type: "money" }],
          rows: list.map((i) => ({ key: String(i._id), href: `/w/${slug}/purchases/invoices/${i._id}`, cells: { bill: i.supplierInvoiceNo, date: i.invoiceDate, supplier: i.supplierName, gstin: i.supplierGstin, ...taxCells({ pairs: 0, value: 0, taxable: i.totals.taxablePaise + (i.totals.chargesPaise ?? 0), cgst: i.totals.cgstPaise, sgst: i.totals.sgstPaise, igst: i.totals.igstPaise }), total: i.totalPaise } })),
          total,
          totals: b.n > 1 ? { ...taxCells({ pairs: 0, value: 0, ...b }), total: b.total } : null,
          empty: "No supplier invoices in this period.",
        },
        ...(bought.back.length
          ? [
              {
                id: "back",
                title: "Goods returned to suppliers",
                note: "GST here is worked out from the share of GST on the original invoice.",
                columns: [{ key: "number", label: "Return", type: "code" }, { key: "date", label: "Date", type: "date" }, { key: "supplier", label: "Supplier", type: "text" }, { key: "invoice", label: "Against", type: "code" }, { key: "ref", label: "Supplier's credit note", type: "code" }, { key: "value", label: "Value with GST", type: "money", sum: true }, { key: "gst", label: "GST in it", type: "money", sum: true }] as Column[],
                rows: bought.back.map(({ r, gst }) => ({ key: String(r._id), cells: { number: r.number, date: r.date, supplier: r.supplierName, invoice: r.invoiceNumber, ref: r.creditNoteRef, value: r.valuePaise, gst } })),
              },
            ]
          : []),
      ],
      [],
      ["Taxable value includes freight and other charges on the invoice.", ...(unknown ? [`The GST of ${unknown} ${unknown === 1 ? "return" : "returns"} is not known, because the goods had no invoice.`] : [])],
    );
  }

  const groups = by(taxed, (r) => String(r.rate));
  return done(
    [
      {
        id: "rate",
        title: "Sales by GST rate",
        columns: [{ key: "rate", label: "GST rate", type: "pct" }, { key: "pairs", label: "Pairs", type: "int", sum: true }, { key: "billed", label: "Taxable on bills", type: "money", sum: true }, { key: "less", label: "Less credit notes", type: "money", sum: true }, ...TAX_COLUMNS.map((c) => (c.key === "taxable" ? { ...c, label: "Net taxable value" } : c))],
        rows: groups.map(([key, list]) => ({ key, cells: { rate: list[0].rate, pairs: net(list).pairs, billed: net(list.filter((r) => r.sign === 1)).taxable, less: net(list.filter((r) => r.sign === -1)).taxable, ...taxCells(net(list)) } })),
        empty: "No tax invoices in this period.",
      },
      ...(plain.length
        ? [{ id: "plain", title: "Sales without GST", columns: [{ key: "doc", label: "Document", type: "text" }, { key: "pairs", label: "Pairs", type: "int", sum: true }, { key: "value", label: "Value after returns", type: "money", sum: true }] as Column[], rows: by(plain, (r) => r.doc).map(([doc, list]) => ({ key: doc, cells: { doc: DOCUMENT_LABELS[doc as keyof typeof DOCUMENT_LABELS] ?? doc, pairs: net(list).pairs, value: net(list).value } })) }]
        : []),
    ],
    groups.length ? [{ id: "rate", kind: "bars", type: "money", title: "Net taxable value by GST rate", items: groups.map(([, list]) => ({ label: `${list[0].rate}%`, value: Math.max(0, net(list).taxable) })), wide: true }] : [],
    [`Shop GSTIN: ${s.shop.gstin || "not recorded"}. Bills carry the GSTIN of the shop, whichever branch made them.`],
  );
}
