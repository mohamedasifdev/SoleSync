/**
 * One small shop history, made with the real services at fixed moments. Every
 * expected figure below was worked out by hand from this list, in rupees:
 *
 *   A  sells at 1,120 with 12% GST in it (1,000 + 120). Bought on 10 Jan: ten
 *      pairs of 7 Black at 600 + GST. Other sizes only have the product's
 *      purchase price of 500.
 *   B  sells at 1,120; no purchase price, so no cost and no HSN code.
 *   C  an EU-size shoe at 560, never sold.
 *
 *   31 Mar 11:50 pm  S1  A 7 Black                          1,120 cash
 *    1 Apr 12:10 am  S2  A 7 Black                          1,120 UPI
 *   10 Apr           S3  2 x A 7 Black, 10% off, to Kumar   2,016 cash 1,000 + UPI 1,016
 *   10 Apr           S4  A 8 Black + B 7 Black, 224 off     2,016 debit card
 *   12 Apr           one pair of S3 back, resellable       -1,008 cash
 *   15 Apr           S2's pair swapped for A 8 Black        S5 1,120 against 1,120
 *   16 Apr           S6  A 7 Tan                            1,120 cash
 *   17 Apr           S6 cancelled                          -1,120 cash
 *   20 Apr           S7  A 7 Black at Second, to Kumar      1,120 cash
 *   21 Apr           A 8 Black of S4 back, damaged         -1,008 cash
 */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { key, openShop } from "./shop.mjs";

// Loaded first, so that their indexes exist when the expiring ones are dropped below.
await Promise.all(["Assistant", "AuthToken", "OnboardingDraft", "RateLimit"].map((m) => import(`@/models/${m}`)));

const at = (iso) => mock.timers.setTime(Date.parse(iso));
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-10T10:00:00+05:30") });
const s = await openShop("april");
// The database deletes expired documents by its own clock, which is months ahead of this one.
for (const m of Object.values(s.mongoose.models)) for (const [fields, o] of m.schema.indexes()) if ("expireAfterSeconds" in o) await m.collection.dropIndex(Object.entries(fields).flat().join("_"));
const load = (...m) => Promise.all(m.map((x) => import(`@/lib/${x}`)));
const [billing, saleRules, returns, customers, buying, payments, back, suppliers, buyRules, expenses, expenseRules, stock, build, saved, saleQueries] = await load("sales/billing", "sales/validation", "sales/returns", "sales/customers", "purchases/receiving", "purchases/payments", "purchases/returns", "purchases/suppliers", "purchases/validation", "expenses/expenses", "expenses/validation", "inventory/stock", "reports/build", "reports/saved", "sales/queries");
const ok = (r) => {
  assert.ok(r.ok, JSON.stringify(r));
  return r;
};
const R = (rupees) => Math.round(rupees * 100);
const ctx = await s.as("owner");
const MAIN = String(s.main._id);
const SECOND = String(s.second._id);

const A = await s.product(ctx, "AA1", { name: "Alpha Derby", mrp: "1200", sellingPrice: "1120", hsnCode: "6403" });
const B = await s.product(ctx, "BB1", { name: "Bare Sandal", mrp: "1200", sellingPrice: "1120", purchasePrice: "0" });
await s.product(ctx, "CC1", { name: "Euro Loafer", mrp: "600", sellingPrice: "560", purchasePrice: "250", sizeSystem: "eu", sizes: ["41", "42"], hsnCode: "6404" });
const supplier = ok(await suppliers.createSupplier(ctx, buyRules.supplierCreateSchema.parse({ name: "Kovai Leather", mobile: "9840012345", paymentTermDays: 30, requestKey: key(), gstin: "33AAAAA0000A1Z5" }), "Test Owner")).id;
ok(await buying.directPurchase(ctx, buyRules.directSchema.parse({ requestKey: key(), supplierId: supplier, branchId: MAIN, supplierInvoiceNo: "KL-1", invoiceDate: "2026-01-10", charges: "100", chargesGstRate: 18, lines: [{ variantId: String(A.v["7B"]._id), quantity: 10, unitCost: "600", gstRate: 12 }], paidNow: "2000", method: "cash" }), "Test Owner"));
ok(await stock.transferStock(ctx, { fromBranchId: MAIN, toBranchId: SECOND, requestKey: key(), lines: [{ variantId: String(A.v["7B"]._id), quantity: 2 }], note: "" }, "Test Owner"));
const kumar = ok(await customers.createCustomer(ctx, saleRules.customerSchema.parse({ name: "Kumar Stores", mobile: "9876543210", gstin: "33BBBBB1111B1Z5" }))).id;

const sell = async (when, lines, pays, more = {}) => {
  at(when);
  const cart = { lines: lines.map(([v, quantity, discount]) => ({ variantId: String(v._id), quantity, ...(discount ? { discount } : {}) })), ...more.cart };
  return ok(await billing.completeSale(more.ctx ?? ctx, saleRules.completeSaleSchema.parse({ requestKey: key(), branchId: more.branch ?? MAIN, cart, payments: pays.map(([method, amount]) => ({ method, amount: String(amount) })), confirmed: true, expectedTotalPaise: R(pays.reduce((n, p) => n + p[1], 0)) }), "Test Owner"));
};
await sell("2026-03-31T23:50:00+05:30", [[A.v["7B"], 1]], [["cash", 1120]]);
const S2 = await sell("2026-04-01T00:10:00+05:30", [[A.v["7B"], 1]], [["upi", 1120]]);
const S3 = await sell("2026-04-10T11:00:00+05:30", [[A.v["7B"], 2, { kind: "percent", value: 1000 }]], [["cash", 1000], ["upi", 1016]], { cart: { customerId: kumar } });
const S4 = await sell("2026-04-10T12:00:00+05:30", [[A.v["8B"], 1], [B.v["7B"], 1]], [["debit_card", 2016]], { cart: { billDiscount: { kind: "amount", value: R(224) } } });
const giveBack = async (when, saleId, line, condition, reason) => {
  at(when);
  return ok(await returns.createReturn(ctx, saleRules.returnSchema.parse({ requestKey: key(), saleId, branchId: MAIN, lines: [{ line, quantity: 1, reason, condition }], refund: { method: "cash" } }), "Test Owner"));
};
await giveBack("2026-04-12T15:00:00+05:30", S3.id, 0, "resellable", "size");
at("2026-04-15T16:00:00+05:30");
ok(await returns.createExchange(ctx, saleRules.exchangeSchema.parse({ requestKey: key(), saleId: S2.id, branchId: MAIN, lines: [{ line: 0, quantity: 1, reason: "size", condition: "resellable" }], replacements: [{ variantId: String(A.v["8B"]._id), quantity: 1 }], expectedDifferencePaise: 0, confirmed: true }), "Test Owner"));
const S6 = await sell("2026-04-16T10:00:00+05:30", [[A.v["7T"], 1]], [["cash", 1120]]);
at("2026-04-17T10:00:00+05:30");
ok(await returns.cancelSale(ctx, saleRules.cancelSaleSchema.parse({ requestKey: key(), saleId: S6.id, reason: "Billed twice", conditions: ["resellable"] }), "Test Owner"));
await sell("2026-04-20T18:00:00+05:30", [[A.v["7B"], 1]], [["cash", 1120]], { branch: SECOND, cart: { customerId: kumar } });
const S4lines = (await s.Sale.findById(S4.id).lean()).lines;
await giveBack("2026-04-21T10:00:00+05:30", S4.id, S4lines.findIndex((l) => l.articleNumber === "AA1"), "damaged", "damaged");

at("2026-04-25T10:00:00+05:30");
const invoice = await s.PurchaseInvoice.findOne().lean();
ok(await payments.recordPayment(ctx, buyRules.paymentSchema.parse({ requestKey: key(), supplierId: supplier, date: "2026-04-25", amount: "3000", method: "bank", reference: "NEFT1", allocations: [{ invoiceId: String(invoice._id), amount: "3000" }] }), "Test Owner"));
at("2026-04-26T10:00:00+05:30");
const receipt = await s.GoodsReceipt.findOne().lean();
ok(await back.createReturn(ctx, buyRules.returnSchema.parse({ requestKey: key(), receiptId: String(receipt._id), date: "2026-04-26", reason: "Sole came off", lines: [{ variantId: String(A.v["7B"]._id), quantity: 1, condition: "defective" }] }), "Test Owner"));

const manager = async () => {
  const c = await s.as("manager");
  return { ...c, permissions: new Set([...c.permissions, "expenses.view", "expenses.manage"]) };
};
at("2026-04-28T10:00:00+05:30");
const categories = Object.fromEntries((await expenses.listExpenseCategories(ctx)).map((c) => [c.name, c.id]));
const expenseInput = (more) => expenseRules.createExpenseSchema.parse({ requestKey: key(), title: "Monthly bill", date: "2026-04-05", method: "cash", branchId: MAIN, ...more });
const spend = async (who, more) => expenses.createExpense(who, expenseInput(more), "Test");
const rent = ok(await spend(ctx, { title: "April rent", categoryId: categories["Shop rent"], amount: "500", method: "bank" }));
const salary = ok(await spend(ctx, { title: "Salary", categoryId: categories["Employee salary"], amount: "300", branchId: "" }));
const pending = ok(await spend(await manager(), { title: "Power bill", categoryId: categories.Electricity, amount: "100" }));
ok(await spend(ctx, { title: "Racks", categoryId: categories["Furniture and equipment"], amount: "1000" }));
const mistake = ok(await spend(ctx, { title: "Typed twice", categoryId: categories.Cleaning, amount: "50" }));
ok(await expenses.decideExpense(ctx, expenseRules.decideExpenseSchema.parse({ id: mistake.id, decision: "cancel", reason: "Entered twice" }), "Test Owner"));

at("2026-05-01T09:00:00+05:30");

export { at, s, load, billing, saleRules, returns, customers, buying, payments, back, suppliers, buyRules, expenses, expenseRules, stock, build, saved, saleQueries, ok, R, ctx, MAIN, SECOND, A, B, supplier, kumar, sell, S2, S3, S4, giveBack, S6, S4lines, invoice, receipt, manager, categories, expenseInput, spend, rent, salary, pending, mistake };
