/**
 * Shop roles and permissions: the single source of truth. Pure data, safe
 * to import on the client for display, but every decision is enforced on
 * the server (src/lib/rbac/context.ts). Hiding a button is never the check.
 *
 * Platform roles (super admin) live on the User and are deliberately not
 * part of this table: a super admin gets no access to a shop's data unless
 * they are also a member of it.
 */

export const ROLES = ["owner", "manager", "staff"] as const;
export type Role = (typeof ROLES)[number];

/** Roles that can be given through an invitation. Owners are promoted, never invited. */
export const INVITABLE_ROLES = ["manager", "staff"] as const satisfies readonly Role[];
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Shop owner",
  manager: "Branch manager",
  staff: "Cashier / Staff",
};

export const ROLE_SUMMARY: Record<Role, string> = {
  owner: "Full access: branches, team, roles and business settings.",
  manager: "Runs assigned branches: operations, stock and branch reports.",
  staff: "Billing and returns at assigned branches, with limited stock view.",
};

export const PERMISSIONS = {
  "workspace.view": "Open the workspace",
  "settings.view": "View business details and settings",
  "settings.manage": "Change business settings",
  "branches.view": "View branches",
  "branches.manage": "Create, edit and deactivate branches",
  "members.view": "View team members",
  "members.manage": "Change roles, branches and member status",
  "invitations.manage": "Invite, resend and revoke invitations",
  "audit.view": "View the activity log",
  "reports.all": "View business-wide and financial reports",
  "reports.branch": "View reports for assigned branches",
  "reports.own": "See a summary of your own sales",
  "expenses.view": "See expenses at assigned branches, except salaries",
  "expenses.manage": "Record expenses at assigned branches",
  "expenses.approve": "Approve, change and cancel recorded expenses",
  "expenses.salaries": "See salary and other private expenses",
  "products.manage": "Add and edit products, prices, categories and brands",
  "inventory.manage": "Adjust stock at assigned branches",
  "inventory.transfer": "Transfer stock between branches",
  "inventory.costs": "See purchase prices and stock value",
  "inventory.import": "Import products and opening stock from CSV",
  "inventory.export": "Export products, stock and stock history",
  "inventory.view": "View products, selling prices and stock",
  "barcodes.manage": "Create barcodes and link manufacturer barcodes",
  "labels.print": "Print barcode and QR labels",
  "labels.templates": "Save and delete label designs",
  "counts.manage": "Run stock counts at assigned branches",
  "counts.approve": "Approve stock counts, which corrects the stock",
  "suppliers.view": "View supplier contact details",
  "suppliers.manage": "Add, edit and archive suppliers",
  "purchases.view": "View purchase orders and receiving history",
  "purchases.order": "Draft purchase orders for assigned branches",
  "purchases.approve": "Confirm and cancel purchase orders",
  "purchases.receive": "Receive goods against purchase orders",
  "purchases.costs": "See purchase costs and invoice amounts",
  "purchases.finance": "Record invoices, payments, returns and supplier ledgers",
  "billing.operate": "Create bills",
  "returns.operate": "Process returns",
  "sales.view": "View your own bills",
  "sales.all": "View every bill at your branches",
  "sales.cancel": "Cancel bills",
  "sales.profit": "See cost and gross profit of sales",
  "receipts.share": "Print, download and share bills you can open",
  "receipts.links": "Revoke and replace customers' bill links",
  "receipts.history": "See how bills were printed and shared",
  "customers.manage": "Add, edit and look up customers",
  "customers.totals": "See how much customers have bought",
  "offline.use": "Bill without internet on a prepared counter",
  "offline.review": "Decide offline bills that need review",
  "offline.manage": "Set up offline billing and its counters",
  "intelligence.view": "See demand forecasts and stock advice for assigned branches",
  "intelligence.manage": "Refresh forecasts, set buying rules and prepare picture search",
  "visual.search": "Find products from a picture",
  "ai.use": "Ask the AI assistant, where the owner has opened it for the role",
  "ai.manage": "Set up the AI assistant and see its usage",
} as const;

export type Permission = keyof typeof PERMISSIONS;

const ALL = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: ALL,
  manager: [
    "workspace.view",
    "branches.view",
    "members.view",
    "reports.branch",
    "reports.own",
    "inventory.manage",
    "inventory.export",
    "inventory.view",
    "labels.print",
    "counts.manage",
    "suppliers.view",
    "purchases.view",
    "purchases.order",
    "purchases.receive",
    "billing.operate",
    "returns.operate",
    "sales.view",
    "sales.all",
    "sales.cancel",
    "receipts.share",
    "receipts.links",
    "receipts.history",
    "customers.manage",
    "customers.totals",
    "offline.use",
    "offline.review",
    "intelligence.view",
    "visual.search",
    "ai.use",
  ],
  staff: ["workspace.view", "branches.view", "reports.own", "inventory.view", "billing.operate", "returns.operate", "sales.view", "receipts.share", "customers.manage", "visual.search", "ai.use"],
};

/** What the owner may give one member beyond their role, on the Team page. Anything else stored is ignored. */
export const GRANTABLE: Record<Role, readonly Permission[]> = {
  owner: [],
  manager: ["counts.approve", "barcodes.manage", "labels.templates", "expenses.view", "expenses.manage"],
  staff: ["labels.print", "counts.manage", "offline.use", "intelligence.view"],
};

/** The role's permissions plus what this member was given. */
export function permissionsOf(role: Role, extra: readonly string[] | null | undefined): Set<Permission> {
  return new Set([...ROLE_PERMISSIONS[role], ...GRANTABLE[role].filter((p) => extra?.includes(p))]);
}

export function hasPermission(role: Role, permission: Permission) {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Owners work across every branch; other roles only where assigned. */
export const roleSeesAllBranches = (role: Role) => role === "owner";

export const isRole = (value: unknown): value is Role => typeof value === "string" && (ROLES as readonly string[]).includes(value);
