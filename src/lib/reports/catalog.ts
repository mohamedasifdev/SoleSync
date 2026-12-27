import type { Permission } from "@/lib/rbac/permissions";

/**
 * Every report: its name, who may open it, its views and the filters that
 * apply. Pure data, safe on the client; the server checks `allowed` again on
 * every request (src/lib/reports/build.ts).
 */

type Has = (p: Permission) => boolean;
export type FilterKey = "period" | "compare" | "branch" | "grain" | "product" | "metric" | "system" | "days" | "supplier";
export type ReportKey =
  | "overview"
  | "sales"
  | "profit"
  | "inventory"
  | "products"
  | "ageing"
  | "movements"
  | "purchases"
  | "suppliers"
  | "customers"
  | "returns"
  | "expenses"
  | "payments"
  | "gst"
  | "branches"
  | "staff"
  | "my-sales";

export type ReportGroup = "Business" | "Sales" | "Stock" | "Money and tax" | "People and branches";
export type View = { value: string; label: string; /** Extra permission for this view. */ needs?: Permission };
export type ReportDef = {
  key: ReportKey;
  title: string;
  about: string;
  group: ReportGroup;
  allowed: (has: Has) => boolean;
  views?: readonly View[];
  filters: readonly FilterKey[];
};

const staffed = (has: Has) => has("reports.all") || has("reports.branch");
const owner = (has: Has) => has("reports.all");

export const SALES_VIEWS: readonly View[] = [
  { value: "time", label: "Over time" },
  { value: "hour", label: "By hour" },
  { value: "product", label: "Products" },
  { value: "variant", label: "Sizes and colours of each product" },
  { value: "category", label: "Categories" },
  { value: "brand", label: "Brands" },
  { value: "size", label: "Sizes" },
  { value: "colour", label: "Colours" },
  { value: "branch", label: "Branches" },
  { value: "cashier", label: "Cashiers" },
  { value: "customer", label: "Customers", needs: "customers.totals" },
  { value: "method", label: "Payment methods" },
  { value: "bills", label: "Bills" },
];

export const REPORTS: readonly ReportDef[] = [
  { key: "overview", title: "Business overview", about: "Sales, returns, revenue and stock at a glance, against the previous period.", group: "Business", allowed: staffed, filters: ["period", "compare", "branch"] },
  { key: "profit", title: "Profit and loss", about: "Revenue less cost of goods and running costs, with what is and is not known.", group: "Business", allowed: owner, filters: ["period", "compare", "branch", "grain", "product"], views: [{ value: "time", label: "Over time" }, { value: "product", label: "Products" }, { value: "category", label: "Categories" }, { value: "brand", label: "Brands" }, { value: "branch", label: "Branches" }, { value: "missing", label: "Missing costs" }] },

  { key: "sales", title: "Sales", about: "By day, hour, product, size, colour, cashier, customer or payment method, down to the bill.", group: "Sales", allowed: staffed, views: SALES_VIEWS, filters: ["period", "compare", "branch", "grain", "product"] },
  { key: "products", title: "Best sellers and size demand", about: "What sells, in which sizes and colours, and where the stock does not match.", group: "Sales", allowed: staffed, views: [{ value: "best", label: "Best sellers" }, { value: "sizes", label: "Sizes" }, { value: "colours", label: "Colours" }, { value: "heatmap", label: "Size and colour map" }], filters: ["period", "branch", "product", "metric", "system"] },
  { key: "returns", title: "Returns and exchanges", about: "What comes back, why, and which sizes people swap.", group: "Sales", allowed: staffed, views: [{ value: "reasons", label: "Reasons" }, { value: "product", label: "Products" }, { value: "size", label: "Sizes" }, { value: "colour", label: "Colours" }, { value: "category", label: "Categories" }, { value: "brand", label: "Brands" }, { value: "branch", label: "Branches" }, { value: "exchanges", label: "Size exchanges" }, { value: "list", label: "All returns" }], filters: ["period", "compare", "branch", "product"] },
  { key: "customers", title: "Customers", about: "New, returning and top customers, and how often they buy.", group: "Sales", allowed: (has) => staffed(has) && has("customers.totals"), views: [{ value: "top", label: "Top customers" }, { value: "new", label: "New customers" }, { value: "returners", label: "Returns and exchanges" }], filters: ["period", "compare", "branch"] },

  { key: "inventory", title: "Stock on hand", about: "Pairs by branch, brand, size and colour, what is low or too much, and its value.", group: "Stock", allowed: staffed, views: [{ value: "product", label: "Products" }, { value: "branch", label: "Branches" }, { value: "category", label: "Categories" }, { value: "brand", label: "Brands" }, { value: "size", label: "Sizes" }, { value: "colour", label: "Colours" }, { value: "low", label: "Low stock" }, { value: "out", label: "Out of stock" }, { value: "over", label: "Too much stock" }, { value: "missing", label: "Missing costs", needs: "inventory.costs" }], filters: ["branch", "product"] },
  { key: "ageing", title: "Fast, slow and dead stock", about: "How quickly each product sells and how long its stock has been waiting.", group: "Stock", allowed: staffed, views: [{ value: "speed", label: "By product" }, { value: "age", label: "Age of stock" }], filters: ["days", "branch", "product"] },
  { key: "movements", title: "Stock movements", about: "Everything that went in and out, transfers, damage and count differences.", group: "Stock", allowed: staffed, views: [{ value: "summary", label: "By type" }, { value: "list", label: "All movements" }, { value: "adjustments", label: "Damaged, missing, corrected" }, { value: "transfers", label: "Transfers" }, { value: "counts", label: "Stock counts" }], filters: ["period", "branch", "product"] },
  { key: "purchases", title: "Purchases", about: "Orders, goods received and returned, invoices and cost history.", group: "Stock", allowed: (has) => staffed(has) && has("purchases.view"), views: [{ value: "time", label: "Over time" }, { value: "product", label: "Products" }, { value: "category", label: "Categories" }, { value: "brand", label: "Brands" }, { value: "branch", label: "Branches" }, { value: "orders", label: "Orders" }, { value: "invoices", label: "Invoices", needs: "purchases.finance" }, { value: "prices", label: "Cost changes", needs: "purchases.costs" }], filters: ["period", "compare", "branch", "grain", "product", "supplier"] },
  { key: "suppliers", title: "Suppliers", about: "What is owed and when it is due, and how well each supplier delivers.", group: "Stock", allowed: (has) => owner(has) && has("purchases.finance"), views: [{ value: "ageing", label: "What is owed" }, { value: "performance", label: "Deliveries" }], filters: ["period"] },

  { key: "payments", title: "Payments and daily cash", about: "Money received and paid out by method, day and cashier.", group: "Money and tax", allowed: staffed, views: [{ value: "day", label: "By day" }, { value: "branch", label: "By branch" }, { value: "cashier", label: "By cashier" }], filters: ["period", "compare", "branch"] },
  { key: "expenses", title: "Expenses", about: "Running costs by category, branch and month.", group: "Money and tax", allowed: (has) => has("expenses.view") && staffed(has), views: [{ value: "category", label: "Categories" }, { value: "month", label: "Months" }, { value: "branch", label: "Branches" }, { value: "method", label: "Payment methods" }, { value: "list", label: "All expenses" }], filters: ["period", "compare", "branch"] },
  { key: "gst", title: "GST summary", about: "Taxable value and GST by rate and HSN, with invoice and credit note registers.", group: "Money and tax", allowed: owner, views: [{ value: "rate", label: "By rate" }, { value: "hsn", label: "By HSN" }, { value: "b2b", label: "B2B and B2C" }, { value: "invoices", label: "Invoice register" }, { value: "credit", label: "Credit notes" }, { value: "purchases", label: "Purchases" }], filters: ["period", "branch"] },

  { key: "branches", title: "Branch comparison", about: "Your branches side by side: sales, stock, returns and payments.", group: "People and branches", allowed: staffed, views: [{ value: "compare", label: "Side by side" }, { value: "products", label: "Products across branches" }, { value: "transfers", label: "Transfers" }], filters: ["period", "compare", "product"] },
  { key: "staff", title: "Staff activity", about: "Bills, returns and payments recorded by each person.", group: "People and branches", allowed: staffed, views: [{ value: "people", label: "People" }, { value: "payments", label: "Payments taken" }], filters: ["period", "branch"] },
  { key: "my-sales", title: "My sales", about: "Your own bills and the payments you took.", group: "People and branches", allowed: (has) => has("reports.own") && !staffed(has), filters: ["period"] },
];

export const reportDef = (key: string) => REPORTS.find((r) => r.key === key) ?? null;
export const reportsFor = (permissions: ReadonlySet<Permission>) => REPORTS.filter((r) => r.allowed((p) => permissions.has(p)));
export const viewsFor = (def: ReportDef, has: Has) => (def.views ?? []).filter((v) => !v.needs || has(v.needs));

export const HEATMAP_METRICS = [
  { value: "pairs", label: "Pairs sold" },
  { value: "net", label: "Net sales" },
  { value: "stock", label: "In stock now" },
  { value: "returns", label: "Pairs returned" },
  { value: "through", label: "Sell-through" },
] as const;
