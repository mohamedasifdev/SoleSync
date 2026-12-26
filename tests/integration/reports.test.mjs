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
import { mock, test } from "node:test";
import { key, openShop } from "../support/shop.mjs";

const at = (iso) => mock.timers.setTime(Date.parse(iso));
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-10T10:00:00+05:30") });
const s = await openShop("reports");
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
const APRIL = { from: "2026-04-01", to: "2026-04-30" };
const report = async (name, q = {}, who = ctx, mode = "export") => (await build.buildReport(who, name, { ...APRIL, ...q }, mode))?.report;
const metric = (r, k) => r.metrics.find((m) => m.key === k)?.value;
const previous = (r, k) => r.metrics.find((m) => m.key === k)?.previous;
const table = (r, id) => r.tables.find((t) => t.id === id);
const cell = (r, id, name, col) => table(r, id).rows.find((x) => Object.values(x.cells).includes(name))?.cells[col];

test("the overview adds up to the hand-worked totals", async () => {
  const r = await report("overview");
  const expected = { net: 4256, gross: 8960, discount: 448, refund: 4256, revenue: 3800, gst: 456, cogs: 2200, profit: 700, opex: 800, operating: -100, average: 1478.4 };
  for (const [k, v] of Object.entries(expected)) assert.equal(metric(r, k), R(v), k);
  assert.deepEqual([metric(r, "bills"), metric(r, "pairs"), metric(r, "rate"), metric(r, "customers")], [5, 7, 42.86, 1]);
  assert.equal(previous(r, "net"), R(1120));
  assert.equal(previous(r, "profit"), R(400));
  assert.equal(metric(r, "stock"), 123);
  assert.equal(metric(r, "value"), R(33600));
  assert.equal(metric(r, "owed"), R(1166));
  // Every line of the statement follows from the ones above.
  const line = (k) => table(r, "summary").rows.find((x) => x.key === k).cells.amount;
  assert.equal(line("gross") + line("discount") + line("added") + line("refund"), line("net"));
  assert.equal(line("net") + line("gst"), line("revenue"));
  assert.equal(line("revenue") + line("unknown") + line("cogs"), line("profit"));
  assert.equal(line("profit") + line("opex"), line("operating"));
  assert.match(r.warnings.join(" "), /1 of 8 pairs billed have no recorded cost, worth ₹900/);
});

test("figures match the stored records, added up without the reporting code", async () => {
  const [sales, returned] = await Promise.all([s.Sale.find({ shopId: s.alpha._id, date: { $gte: APRIL.from, $lte: APRIL.to } }).lean(), s.SalesReturn.find({ shopId: s.alpha._id, date: { $gte: APRIL.from, $lte: APRIL.to } }).lean()]);
  const total = (list, f) => list.reduce((n, x) => n + f(x), 0);
  const r = await report("sales");
  assert.equal(metric(r, "net"), total(sales, (x) => x.totals.totalPaise) - total(returned, (x) => x.totals.refundPaise));
  assert.equal(metric(r, "revenue"), total(sales, (x) => x.totals.taxablePaise) - total(returned, (x) => x.totals.taxablePaise));
  const dashboard = await saleQueries.salesFigures(ctx, APRIL, [MAIN, SECOND]);
  assert.equal(dashboard.net ?? dashboard.netPaise, metric(r, "net"));
});

test("every way of cutting sales gives the same total", async () => {
  for (const view of ["time", "hour", "product", "variant", "category", "brand", "size", "colour", "branch", "cashier", "customer"]) {
    const t = table(await report("sales", { view }), "breakdown");
    const sum = (k) => t.rows.reduce((n, x) => n + (x.cells[k] ?? 0), 0);
    assert.deepEqual([sum("net"), sum("revenue"), sum("gst"), sum("pairs")], [R(4256), R(3800), R(456), 7], view);
    if (t.rows.length > 1) assert.deepEqual([t.totals.net, t.totals.pairs], [R(4256), 7], view);
  }
  assert.equal(cell(await report("sales", { view: "customer" }), "breakdown", "Kumar Stores", "net"), R(2128));
  assert.equal(cell(await report("sales", { view: "size" }), "breakdown", "UK 7", "net"), R(1008 + 1008 + 1120));
  assert.equal(cell(await report("sales", { view: "size" }), "breakdown", "UK 8", "net"), R(1120));
  assert.equal(cell(await report("sales", { view: "method" }), "methods", "UPI", "paid"), R(2136));
});

test("days and financial years turn at midnight in the shop's time zone", async () => {
  const one = async (from, to) => metric(await report("sales", { from, to }), "bills");
  assert.deepEqual([await one("2026-03-31", "2026-03-31"), await one("2026-04-01", "2026-04-01")], [1, 1]);
  const fy = async (period) => metric((await build.buildReport(ctx, "sales", { period }, "export")).report, "bills");
  assert.deepEqual([await fy("last_fy"), await fy("this_fy"), await fy("last_month"), await fy("this_month")], [1, 5, 5, 0]);
  const hours = table(await report("sales", { from: "2026-04-01", to: "2026-04-01", view: "hour" }), "breakdown").rows.filter((r) => r.cells.bills);
  assert.deepEqual(hours.map((r) => r.cells.name), ["12 am to 1 am"]);
});

test("profit by product and branch, and what has no cost", async () => {
  const p = await report("profit", { view: "product" });
  assert.equal(cell(p, "breakdown", "Alpha Derby", "profit"), R(700));
  assert.equal(cell(p, "breakdown", "Bare Sandal", "profit"), null);
  assert.equal(cell(p, "breakdown", "Bare Sandal", "missing"), 1);
  assert.equal(metric(p, "margin"), Math.round((700 / 2900) * 1e4) / 100);
  const b = await report("profit", { view: "branch" });
  assert.deepEqual([cell(b, "breakdown", "Main", "profit"), cell(b, "breakdown", "Main", "opex"), cell(b, "breakdown", "Second", "profit"), cell(b, "breakdown", "Whole shop (not one branch)", "opex")], [R(300), R(500), R(400), R(300)]);
  assert.equal(table(b, "breakdown").totals.operating, R(-100));
  const m = await report("profit", { view: "missing" });
  assert.deepEqual([metric(m, "received"), metric(m, "product"), metric(m, "none"), metric(m, "value")], [4, 3, 1, R(900)]);
  // Changing today's cost does not touch a past profit.
  await s.Product.updateOne({ _id: A.id }, { $set: { purchasePrice: R(5) } });
  assert.equal(metric(await report("profit"), "profit"), R(700));
  await s.Product.updateOne({ _id: A.id }, { $set: { purchasePrice: R(500) } });
});

test("expenses: approval, salaries, whole-shop costs and lasting purchases", async () => {
  const r = await report("expenses");
  assert.deepEqual([metric(r, "operating"), metric(r, "capital"), metric(r, "pending")], [R(800), R(1000), R(100)]);
  assert.equal(cell(r, "expenses", "Shop rent", "running"), R(500));
  assert.equal(cell(r, "expenses", "Cleaning", "running"), undefined, "a cancelled expense counts nowhere");
  const mgr = await manager();
  const theirs = await report("expenses", { view: "list" }, mgr);
  assert.ok(!JSON.stringify(theirs).includes("Salary"), "a manager never sees salaries");
  assert.equal(await expenses.getExpense(mgr, salary.id), null);
  assert.equal((await expenses.decideExpense(mgr, { id: pending.id, decision: "approve", reason: "" }, "Test Manager")).ok, false);
  assert.equal((await expenses.editExpense(mgr, expenseRules.editExpenseSchema.parse({ title: "Monthly bill", date: "2026-04-05", method: "cash", branchId: MAIN, categoryId: categories["Shop rent"], amount: "1", id: rent.id, revision: 0 }), "M")).ok, false);
  assert.equal((await spend(mgr, { categoryId: categories.Electricity, amount: "10", branchId: SECOND })).ok, false, "not their branch");
  assert.equal((await spend(mgr, { categoryId: categories["Employee salary"], amount: "10" })).ok, false, "not their category");
  assert.equal((await spend(await s.as("staff"), { categoryId: categories.Electricity, amount: "10" })).ok, false, "a cashier records none");
  assert.equal((await spend(ctx, { title: "April rent", categoryId: categories["Shop rent"], amount: "500" })).code, "duplicate");
  await assert.rejects(s.Expense.deleteOne({ _id: rent.id }), /permanent/);
  // Approving moves it into the profit once.
  ok(await expenses.decideExpense(ctx, { id: pending.id, decision: "approve", reason: "" }, "Test Owner"));
  assert.equal(metric(await report("profit"), "opex"), R(900));
  ok(await expenses.decideExpense(ctx, { id: pending.id, decision: "cancel", reason: "Put back for the next test" }, "Test Owner"));
  assert.equal(metric(await report("profit"), "opex"), R(800));
});

test("payments: money in and out, never called sales or a drawer balance", async () => {
  const r = await report("payments");
  const want = { in: 7392, cash: 3240, upi: 2136, card: 2016, refund: 3136, spent: 1800, suppliers: 3000, net: -544 };
  for (const [k, v] of Object.entries(want)) assert.equal(metric(r, k), R(v), k);
  assert.equal(metric(r, "netCash"), R(3240 - 3136 - 1300));
  for (const view of ["day", "branch"]) assert.equal(table(await report("payments", { view }), "detail").totals.net, R(-544), view);
  assert.equal(metric(await report("payments", { branch: MAIN }), "suppliers"), undefined, "supplier payments have no branch");
});

test("GST after credit notes, by rate, HSN and buyer, and purchase tax as recorded", async () => {
  const r = await report("gst");
  assert.deepEqual(["taxable", "cgst", "sgst", "igst", "gst"].map((k) => metric(r, k)), [R(3800), R(228), R(228), 0, R(456)]);
  assert.match(r.warnings.join(" "), /1 pair was billed without an HSN code/);
  assert.match(r.warnings.join(" "), /billed at 12% GST after 22 September 2025/);
  const b2b = table(await report("gst", { view: "b2b" }), "b2b").rows;
  assert.deepEqual(b2b.map((x) => [x.cells.type.slice(0, 5), x.cells.taxable]), [["Regis", R(1900)], ["Other", R(1900)]]);
  const hsn = table(await report("gst", { view: "hsn" }), "hsn").rows;
  assert.equal(hsn.reduce((n, x) => n + x.cells.gst, 0), R(456));
  assert.equal(table(await report("gst", { view: "invoices" }), "invoices").rows.length, 6, "cancelled bills stay in the register");
  assert.equal(table(await report("gst", { view: "credit" }), "credit").rows.reduce((n, x) => n + x.cells.gst, 0), R(456));
  const jan = await report("gst", { view: "purchases", from: "2026-01-01", to: "2026-01-31" });
  assert.equal(metric(jan, "input"), R(720 + 18));
  assert.equal(cell(jan, "purchases", "KL-1", "taxable"), R(6100));
  const april = await report("gst", { view: "purchases" });
  assert.deepEqual([table(april, "back").rows[0].cells.value, table(april, "back").rows[0].cells.gst], [R(672), R(72)]);
});

test("suppliers: what is owed agrees with the ledger and is aged by due date", async () => {
  const r = await report("suppliers");
  const row = table(r, "ageing").rows[0].cells;
  assert.deepEqual([row.d90, row.current, row.undated, row.balance], [R(1166), 0, 0, R(1166)], "due 9 February, 81 days late on 1 May");
  assert.equal(metric(r, "overdue"), R(1166));
  assert.deepEqual(r.warnings, []);
  const p = table(await report("suppliers", { view: "performance", from: "2026-01-01", to: "2026-04-30" }), "performance").rows[0].cells;
  assert.deepEqual([p.received, p.back, p.rate, p.lead], [10, 1, 10, null], "no order, so no delivery time is made up");
  const buy = await report("purchases", { from: "2026-01-01", to: "2026-01-31" });
  assert.deepEqual([metric(buy, "value"), metric(buy, "accepted")], [R(6000), 10]);
});

test("customers, returns, exchanges and sizes", async () => {
  const c = await report("customers");
  assert.deepEqual(["buyers", "fresh", "returning", "repeat", "walk"].map((k) => metric(c, k)), [1, 1, 0, 100, 3]);
  assert.ok(!JSON.stringify(c).includes("9876543210"), "the full mobile number is not in the report");
  const r = await report("returns");
  assert.deepEqual(["returned", "refunded", "exchanged", "cancelled"].map((k) => metric(r, k)), [3, 2, 1, 1]);
  assert.equal(metric(r, "sellable"), 66.67);
  const x = await report("returns", { view: "exchanges" });
  assert.deepEqual(table(x, "swaps").rows.map((y) => [y.cells.from, y.cells.to, y.cells.n]), [["UK 7", "UK 8", 1]]);
  assert.match(x.warnings.join(" "), /too few to call a pattern/);
  const sizes = await report("products", { view: "sizes" });
  assert.deepEqual(sizes.charts.map((y) => y.title), ["EU sizes: sold and in stock", "UK sizes: sold and in stock"], "size systems are kept apart");
  const best = table(await report("products"), "best").rows;
  assert.deepEqual(best.map((y) => [y.cells.name, y.cells.pairs]), [["Alpha Derby", 3], ["Bare Sandal", 1]]);
});

test("stock: value, unknown costs, age and speed", async () => {
  const r = await report("inventory");
  assert.deepEqual([metric(r, "pairs"), metric(r, "value")], [123, R(33600)]);
  assert.match(r.warnings.join(" "), /39 pairs have no recorded cost/);
  const speed = await report("ageing");
  assert.equal(speed.tables.at(-1).rows.length > 0, true);
  const b = table(await report("branches"), "branches").rows;
  assert.deepEqual(b.map((x) => [x.cells.name, x.cells.net, x.cells.profit, x.cells.stock]), [["Main", R(3136), R(300), 122], ["Second", R(1120), R(400), 1]]);
  const staff = table(await report("staff"), "staff").rows[0].cells;
  assert.deepEqual([staff.bills, staff.voided, staff.returns, staff.exchanges, staff.cancelled], [5, 1, 2, 1, 1]);
});

test("each role gets its own reports and never a hidden figure", async () => {
  const mgr = await s.as("manager");
  for (const k of ["profit", "gst", "suppliers", "expenses", "my-sales", "nonsense"]) assert.equal(await build.buildReport(mgr, k, APRIL, "export"), null, k);
  const all = await build.buildReport(mgr, "sales", { ...APRIL, branch: SECOND, view: "branch" }, "export");
  assert.equal(metric(all.report, "net"), R(3136), "another branch in the address is ignored");
  const { reportXlsx } = await import("@/lib/reports/xlsx");
  const { reportCsv } = await import("@/lib/reports/csv");
  const HIDDEN = /cost of goods|gross profit|value at cost|operating|to pay suppliers|margin/i;
  for (const [k, q] of [["overview", {}], ["sales", {}], ["inventory", {}], ["inventory", { view: "missing" }], ["products", {}], ["branches", {}], ["purchases", {}], ["purchases", { view: "prices" }], ["ageing", {}], ["movements", { view: "adjustments" }], ["movements", { view: "counts" }], ["staff", {}], ["payments", {}], ["returns", {}], ["customers", {}]]) {
    const b = await build.buildReport(mgr, k, { ...APRIL, ...q }, "export");
    if (!b) continue;
    const labels = [...b.report.metrics.map((m) => m.label), ...b.report.tables.flatMap((t) => t.columns.map((c) => c.label)), ...b.report.charts.flatMap((c) => [c.title, ...(c.series ?? []).map((x) => x.name)])];
    assert.deepEqual(labels.filter((l) => HIDDEN.test(l)), [], `${k} ${q.view ?? ""}`);
    assert.ok(!reportCsv(b.report, b.head).includes("Second,"), k);
    reportXlsx(b.report, b.head);
  }
  const staff = await s.as("staff");
  assert.equal(await build.buildReport(staff, "sales", APRIL, "export"), null);
  assert.equal(metric((await build.buildReport(staff, "my-sales", APRIL, "export")).report, "bills"), 0, "only their own bills");
  const other = await s.as("other");
  assert.equal(metric((await build.buildReport(other, "sales", { ...APRIL, branch: MAIN, product: String(A.id) }, "export")).report, "net"), 0, "another shop sees nothing");
  assert.equal(await expenses.getExpense(other, rent.id), null);
  assert.equal((await expenses.createExpense(other, expenseInput({ categoryId: categories["Shop rent"], amount: "5", branchId: "" }), "x")).ok, false);
});

test("a saved report keeps filters only, and is checked again when opened", async () => {
  const r = ok(await saved.saveReport(ctx, saved.saveReportSchema.parse({ name: "Main profit", report: "profit", filters: { period: "last_month", branch: MAIN, view: "product", evil: "x" } })));
  const doc = await s.SavedReport.findById(r.id).lean();
  assert.deepEqual(doc.filters, { period: "last_month", branch: MAIN, view: "product" });
  assert.equal((await saved.savedReports(ctx))[0].href.includes("/reports/profit?period=last_month"), true);
  const mgr = await s.as("manager");
  assert.deepEqual(await saved.savedReports(mgr), [], "others do not see it");
  assert.equal((await saved.deleteReport(mgr, r.id)).ok, false);
  assert.equal((await saved.saveReport(mgr, saved.saveReportSchema.parse({ name: "Not allowed", report: "profit" }))).ok, false);
  // The owner's saved report, opened after their role changed.
  await s.SavedReport.updateOne({ _id: r.id }, { $set: { userId: s.people.manager._id } });
  assert.equal((await saved.savedReports(mgr))[0].href, null);
  ok(await saved.renameReport(mgr, r.id, "New name"));
  ok(await saved.deleteReport(mgr, r.id));
});

test("a month without records shows zero or nothing, not an error", async () => {
  for (const def of (await import("@/lib/reports/catalog")).REPORTS) {
    for (const v of def.views ?? [{ value: "" }]) {
      const b = await build.buildReport(ctx, def.key, { from: "2024-06-01", to: "2024-06-30", view: v.value }, "screen");
      if (b) for (const t of b.report.tables) for (const row of t.rows) for (const c of Object.values(row.cells)) assert.ok(c === null || typeof c === "string" || Number.isFinite(c), `${def.key} ${v.value} ${JSON.stringify(row.cells)}`);
    }
  }
});

test.after(async () => {
  mock.timers.reset();
  await s.close();
});
