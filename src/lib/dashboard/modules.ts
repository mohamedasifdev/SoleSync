/**
 * The workspace's modules: one list drives the sidebar, the mobile menu and
 * the "not available yet" pages. Pure data, safe on the client. Access is
 * still decided on the server, from the member's role, on every request.
 */
import { hasPermission, type Role } from "@/lib/rbac/permissions";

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
  | "purchases"
  | "suppliers"
  | "billing"
  | "sales"
  | "returns"
  | "customers"
  | "reports"
  | "ai-insights"
  | "branches"
  | "team"
  | "activity"
  | "settings"
  | "solescan";

export type ModuleDef = {
  key: ModuleKey;
  label: string;
  group: ModuleGroup;
  /** Path below /w/[slug]; "" is the dashboard. */
  path: string;
  /** false: the module is planned but not built; its page says so. */
  live: boolean;
  allowed: (role: Role) => boolean;
  /** For planned modules: what it will cover, in one or two plain sentences. */
  planned?: string;
};

const reports = (role: Role) => hasPermission(role, "reports.all") || hasPermission(role, "reports.branch");

export const MODULES: readonly ModuleDef[] = [
  { key: "dashboard", label: "Dashboard", group: "overview", path: "", live: true, allowed: () => true },

  {
    key: "products",
    label: "Products",
    group: "operations",
    path: "/products",
    live: true,
    allowed: (r) => hasPermission(r, "inventory.view"),
    planned: "Your footwear catalogue: brands, styles and colours, with every size kept as its own item so stock and sales stay accurate.",
  },
  {
    key: "inventory",
    label: "Inventory",
    group: "operations",
    path: "/inventory",
    live: true,
    allowed: (r) => hasPermission(r, "inventory.view"),
    planned: "Stock by size and colour at each branch, low-stock alerts, and transfers between branches.",
  },
  {
    key: "purchases",
    label: "Purchases",
    group: "operations",
    path: "/purchases",
    live: true,
    allowed: (r) => hasPermission(r, "purchases.view"),
  },
  {
    key: "suppliers",
    label: "Suppliers",
    group: "operations",
    path: "/suppliers",
    live: true,
    allowed: (r) => hasPermission(r, "suppliers.view"),
  },
  {
    key: "billing",
    label: "Billing / POS",
    group: "operations",
    path: "/billing",
    live: true,
    allowed: (r) => hasPermission(r, "billing.operate"),
  },
  { key: "sales", label: "Sales", group: "operations", path: "/sales", live: true, allowed: (r) => hasPermission(r, "sales.view") },
  {
    key: "returns",
    label: "Returns",
    group: "operations",
    path: "/returns",
    live: true,
    allowed: (r) => hasPermission(r, "returns.operate"),
  },
  { key: "customers", label: "Customers", group: "operations", path: "/customers", live: true, allowed: (r) => hasPermission(r, "customers.manage") },

  {
    key: "reports",
    label: "Reports & analytics",
    group: "intelligence",
    path: "/reports",
    live: false,
    allowed: reports,
    planned: "Sales, stock and branch reports, limited to the branches you can see.",
  },
  {
    key: "ai-insights",
    label: "AI insights",
    group: "intelligence",
    path: "/ai-insights",
    live: false,
    allowed: reports,
    planned: "Suggestions based on your own sales and stock history, such as sizes to reorder and styles that are not selling.",
  },

  { key: "branches", label: "Branches", group: "management", path: "/branches", live: true, allowed: (r) => hasPermission(r, "branches.view") },
  { key: "team", label: "Team", group: "management", path: "/team", live: true, allowed: (r) => hasPermission(r, "members.view") },
  { key: "activity", label: "Activity log", group: "management", path: "/activity", live: true, allowed: (r) => hasPermission(r, "audit.view") },
  { key: "settings", label: "Settings", group: "management", path: "/settings", live: true, allowed: () => true },

  {
    key: "solescan",
    label: "SoleScan",
    group: "integrations",
    path: "/solescan",
    live: false,
    allowed: (r) => hasPermission(r, "inventory.view"),
    planned: "Connects the SoleScan foot scanner at the counter, so its size reading can be used when choosing a product.",
  },
];

/** Modules the role may open, as plain data for the client navigation. */
export function navFor(role: Role) {
  return MODULES.filter((m) => m.allowed(role)).map(({ key, label, group, path, live }) => ({ key, label, group, path, live }));
}

export type NavItem = ReturnType<typeof navFor>[number];

export const plannedModule = (key: string) => MODULES.find((m) => m.key === key && !m.live) ?? null;
