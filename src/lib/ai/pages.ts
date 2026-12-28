import type { Has } from "./tools/common";

/**
 * Pages the assistant may offer as a button, and nothing else: it opens no
 * other address and presses nothing by itself. Each page still checks the
 * member's permission when it is opened.
 */
export type PageDef = { label: string; note: string; path: string; allowed: (has: Has) => boolean };

const staffed = (has: Has) => has("reports.all") || has("reports.branch");
export const PAGES = {
  dashboard: { label: "Open the dashboard", note: "Today at a glance", path: "", allowed: () => true },
  billing: { label: "Open billing", note: "Make a new bill", path: "/billing", allowed: (h) => h("billing.operate") },
  held_bills: { label: "Open held bills", note: "Bills on hold and discounts to approve", path: "/billing/held", allowed: (h) => h("billing.operate") },
  billing_settings: { label: "Open billing settings", note: "Discount limits, returns and payments", path: "/billing/settings", allowed: (h) => h("settings.manage") },
  receipt_settings: { label: "Open invoice settings", note: "How bills look and what they say", path: "/billing/receipts", allowed: (h) => h("settings.manage") },
  sales: { label: "Open sales", note: "Find a bill", path: "/sales", allowed: (h) => h("sales.view") },
  daily_summary: { label: "Open the daily summary", note: "Sales and money of a day", path: "/sales/summary", allowed: (h) => h("sales.all") },
  returns: { label: "Open returns", note: "Take goods back or exchange them", path: "/returns", allowed: (h) => h("returns.operate") },
  customers: { label: "Open customers", note: "Look up or add a customer", path: "/customers", allowed: (h) => h("customers.manage") },
  products: { label: "Open products", note: "Catalogue, prices and stock", path: "/products", allowed: (h) => h("inventory.view") },
  add_product: { label: "Add a product", note: "A new style with its sizes and colours", path: "/products/new", allowed: (h) => h("products.manage") },
  import_products: { label: "Import products", note: "From a CSV file", path: "/products/import", allowed: (h) => h("inventory.import") },
  low_stock: { label: "Show low stock", note: "Products with sizes running low", path: "/products?stock=low", allowed: (h) => h("inventory.view") },
  out_of_stock: { label: "Show finished stock", note: "Products with no pair left", path: "/products?stock=out", allowed: (h) => h("inventory.view") },
  inventory: { label: "Open inventory", note: "Stock by branch and what needs attention", path: "/inventory", allowed: (h) => h("inventory.view") },
  transfers: { label: "Open stock transfers", note: "Move pairs between branches", path: "/inventory/transfers", allowed: (h) => h("inventory.view") },
  stock_counts: { label: "Open stock counts", note: "Count the shelf", path: "/inventory/counts", allowed: (h) => h("inventory.view") },
  barcodes: { label: "Open barcodes", note: "Barcodes of every size and colour", path: "/barcodes", allowed: (h) => h("labels.print") || h("barcodes.manage") },
  print_labels: { label: "Print labels", note: "Barcode and price labels", path: "/barcodes/print", allowed: (h) => h("labels.print") },
  purchases: { label: "Open purchases", note: "Orders, deliveries and supplier bills", path: "/purchases", allowed: (h) => h("purchases.view") },
  purchase_orders: { label: "Open purchase orders", note: "Orders and what is still to arrive", path: "/purchases/orders", allowed: (h) => h("purchases.view") },
  new_purchase_order: { label: "New purchase order", note: "Start a draft yourself", path: "/purchases/orders/new", allowed: (h) => h("purchases.order") },
  supplier_payments: { label: "Open supplier payments", note: "What was paid, and record a payment yourself", path: "/purchases/payments", allowed: (h) => h("purchases.finance") },
  suppliers: { label: "Open suppliers", note: "Contacts and ledgers", path: "/suppliers", allowed: (h) => h("suppliers.view") },
  expenses: { label: "Open expenses", note: "What the shop spends to run", path: "/expenses", allowed: (h) => h("expenses.view") || h("expenses.manage") },
  record_expense: { label: "Record an expense", note: "Enter it yourself", path: "/expenses/new", allowed: (h) => h("expenses.manage") },
  reports: { label: "Open reports", note: "Every report you may see", path: "/reports", allowed: (h) => staffed(h) || h("reports.own") },
  sales_today: { label: "Open today's sales report", note: "Today against yesterday", path: "/reports/sales?period=today", allowed: staffed },
  profit_report: { label: "Open profit and loss", note: "This month", path: "/reports/profit", allowed: (h) => h("reports.all") },
  stock_rules: { label: "Open stock rules", note: "When stock counts as fast, slow or dead", path: "/reports/settings", allowed: (h) => h("reports.all") },
  intelligence: { label: "Open retail intelligence", note: "What is likely to sell, and what to do about it", path: "/intelligence", allowed: (h) => h("intelligence.view") },
  restock: { label: "Open restock advice", note: "What to order, by size and colour", path: "/intelligence/restock", allowed: (h) => h("intelligence.view") },
  slow_stock: { label: "Open slow stock", note: "Products at risk of becoming dead stock", path: "/intelligence/slow-stock", allowed: (h) => h("intelligence.view") },
  picture_search: { label: "Open picture search", note: "Find a shoe from its photo", path: "/visual-search", allowed: (h) => h("visual.search") },
  offline_billing: { label: "Open offline billing", note: "This device and its unsent bills", path: "/offline", allowed: (h) => h("billing.operate") },
  offline_review: { label: "Open offline bills", note: "Bills made without internet and their decisions", path: "/offline/review", allowed: (h) => h("offline.review") || h("offline.use") },
  offline_counters: { label: "Open counters and settings", note: "Which devices may bill offline", path: "/offline/counters", allowed: (h) => h("offline.manage") },
  branches: { label: "Open branches", note: "Your branches", path: "/branches", allowed: (h) => h("branches.view") },
  team: { label: "Open team", note: "People, roles and what each may do", path: "/team", allowed: (h) => h("members.view") },
  ai_settings: { label: "Open assistant settings", note: "Who may use the assistant, limits and usage", path: "/assistant/settings", allowed: (h) => h("ai.manage") },
} as const satisfies Record<string, PageDef>;
export type PageKey = keyof typeof PAGES;

export const pageLink = (slug: string, key: PageKey) => ({ label: PAGES[key].label, note: PAGES[key].note, href: `/w/${slug}${PAGES[key].path}` });
export const pagesFor = (has: Has) => (Object.keys(PAGES) as PageKey[]).filter((k) => PAGES[k].allowed(has));
