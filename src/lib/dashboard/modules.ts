/**
 * The workspace's modules: one list drives the sidebar, the mobile menu and
 * the "not available yet" pages. Pure data, safe on the client. Access is
 * still decided on the server, from the member's permissions, on every request.
 */
import type { Permission } from "@/lib/rbac/permissions";

export const MODULE_GROUPS = [
  { key: "overview", label: "Overview" },
  { key: "operations", label: "Retail operations" },
  { key: "intelligence", label: "Business intelligence" },
  { key: "management", label: "Management" },
  { key: "integrations", label: "Integrations" },
] as const;

export type ModuleGroup = (typeof MODULE_GROUPS)[number]["key"];

export type ModuleKey =
  | "dashboard"
  | "products"
  | "inventory"
  | "barcodes"
  | "purchases"
  | "suppliers"
  | "billing"
  | "sales"
  | "returns"
  | "offline"
  | "customers"
  | "expenses"
  | "reports"
  | "intelligence"
  | "visual"
  | "assistant"
  | "branches"
  | "team"
  | "activity"
  | "settings"
  | "solescan";

type Has = (permission: Permission) => boolean;

export type ModuleDef = {
  key: ModuleKey;
  label: string;
  group: ModuleGroup;
  /** Path below /w/[slug]; "" is the dashboard. */
  path: string;
  /** false: the module is planned but not built; its page says so. */
  live: boolean;
  allowed: (has: Has) => boolean;
  /** For planned modules: what it will cover, in one or two plain sentences. */
  planned?: string;
};

const reports = (has: Has) => has("reports.all") || has("reports.branch");

export const MODULES: readonly ModuleDef[] = [
  { key: "dashboard", label: "Dashboard", group: "overview", path: "", live: true, allowed: () => true },

  {
    key: "products",
    label: "Products",
    group: "operations",
    path: "/products",
    live: true,
    allowed: (has) => has("inventory.view"),
    planned: "Your footwear catalogue: brands, styles and colours, with every size kept as its own item so stock and sales stay accurate.",
  },
  {
    key: "inventory",
    label: "Inventory",
    group: "operations",
    path: "/inventory",
    live: true,
    allowed: (has) => has("inventory.view"),
    planned: "Stock by size and colour at each branch, low-stock alerts, and transfers between branches.",
  },
  { key: "barcodes", label: "Barcodes & labels", group: "operations", path: "/barcodes", live: true, allowed: (has) => has("labels.print") || has("barcodes.manage") },
  {
    key: "purchases",
    label: "Purchases",
    group: "operations",
    path: "/purchases",
    live: true,
    allowed: (has) => has("purchases.view"),
  },
  {
    key: "suppliers",
    label: "Suppliers",
    group: "operations",
    path: "/suppliers",
    live: true,
    allowed: (has) => has("suppliers.view"),
  },
  {
    key: "billing",
    label: "Billing / POS",
    group: "operations",
    path: "/billing",
    live: true,
    allowed: (has) => has("billing.operate"),
  },
  { key: "offline", label: "Offline billing", group: "operations", path: "/offline", live: true, allowed: (has) => has("billing.operate") },
  { key: "sales", label: "Sales", group: "operations", path: "/sales", live: true, allowed: (has) => has("sales.view") },
  {
    key: "returns",
    label: "Returns",
    group: "operations",
    path: "/returns",
    live: true,
    allowed: (has) => has("returns.operate"),
  },
  { key: "customers", label: "Customers", group: "operations", path: "/customers", live: true, allowed: (has) => has("customers.manage") },

  { key: "expenses", label: "Expenses", group: "operations", path: "/expenses", live: true, allowed: (has) => has("expenses.view") || has("expenses.manage") },

  {
    key: "reports",
    label: "Reports & analytics",
    group: "intelligence",
    path: "/reports",
    live: true,
    allowed: (has) => reports(has) || has("reports.own"),
  },
  { key: "intelligence", label: "Retail intelligence", group: "intelligence", path: "/intelligence", live: true, allowed: (has) => has("intelligence.view") },
  { key: "visual", label: "Picture search", group: "intelligence", path: "/visual-search", live: true, allowed: (has) => has("visual.search") },
  { key: "assistant", label: "AI assistant", group: "intelligence", path: "/assistant", live: true, allowed: (has) => has("ai.use") },

  { key: "branches", label: "Branches", group: "management", path: "/branches", live: true, allowed: (has) => has("branches.view") },
  { key: "team", label: "Team", group: "management", path: "/team", live: true, allowed: (has) => has("members.view") },
  { key: "activity", label: "Activity log", group: "management", path: "/activity", live: true, allowed: (has) => has("audit.view") },
  { key: "settings", label: "Settings", group: "management", path: "/settings", live: true, allowed: () => true },

  {
    key: "solescan",
    label: "SoleScan",
    group: "integrations",
    path: "/solescan",
    live: false,
    allowed: (has) => has("inventory.view"),
    planned: "Pairs SoleScan barcode scanners with your branches, so their scans reach the counter and stock counts directly.",
  },
];

/** Modules the member may open, as plain data for the client navigation. */
export function navFor(permissions: ReadonlySet<Permission>) {
  return MODULES.filter((m) => m.allowed((p) => permissions.has(p))).map(({ key, label, group, path, live }) => ({ key, label, group, path, live }));
}

export type NavItem = ReturnType<typeof navFor>[number];

export const plannedModule = (key: string) => MODULES.find((m) => m.key === key && !m.live) ?? null;
