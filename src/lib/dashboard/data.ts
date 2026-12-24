import "server-only";
import { listAudit, listBranches, type AuditRow, type BranchRow } from "@/lib/rbac/branches";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { roleSeesAllBranches, type Role } from "@/lib/rbac/permissions";
import { listInvitations, listMembers } from "@/lib/rbac/team";
import { inventoryHeadline } from "@/lib/inventory/stock";
import { Types } from "mongoose";
import { Shop } from "@/models/Shop";

/**
 * Dashboard data. Everything here is built from the member's authorized
 * context (src/lib/rbac/context.ts): queries are pinned to the shop and,
 * for managers and staff, to their branches. What a role may not see is
 * never loaded, not just hidden.
 *
 * Stock figures come from the inventory module. Sales and billing figures do
 * not exist yet (later phases): their metrics are returned with
 * `value: null` and rendered as "not available yet"; nothing is estimated.
 */

export type MetricSource = "billing" | "inventory";

export type Metric = {
  key: string;
  label: string;
  /** null until the module that produces it exists. */
  value: number | null;
  format: "inr" | "count";
  source: MetricSource;
};

/** Which part of the shop the dashboard describes. */
export function dashboardScope(ctx: WorkspaceContext) {
  if (roleSeesAllBranches(ctx.role)) return { label: "All branches", branchIds: ctx.branches.map((b) => b.id) };
  return { label: ctx.currentBranch?.name ?? "No branch assigned", branchIds: ctx.currentBranch ? [ctx.currentBranch.id] : [] };
}

const METRICS: Record<Role, Omit<Metric, "value">[]> = {
  // Business-wide, including financial figures.
  owner: [
    { key: "sales-today", label: "Today's sales", format: "inr", source: "billing" },
    { key: "revenue-month", label: "Revenue this month", format: "inr", source: "billing" },
    { key: "transactions-today", label: "Bills today", format: "count", source: "billing" },
    { key: "products", label: "Products", format: "count", source: "inventory" },
    { key: "stock", label: "Pairs in stock", format: "count", source: "inventory" },
    { key: "low-stock", label: "Low-stock items", format: "count", source: "inventory" },
  ],
  // The current branch only.
  manager: [
    { key: "sales-today", label: "Today's sales", format: "inr", source: "billing" },
    { key: "transactions-today", label: "Bills today", format: "count", source: "billing" },
    { key: "products", label: "Products", format: "count", source: "inventory" },
    { key: "stock", label: "Pairs in stock", format: "count", source: "inventory" },
    { key: "low-stock", label: "Low-stock items", format: "count", source: "inventory" },
  ],
  // Operational only: no revenue or business-wide figures.
  staff: [
    { key: "my-bills-today", label: "Your bills today", format: "count", source: "billing" },
    { key: "returns-today", label: "Returns today", format: "count", source: "billing" },
    { key: "low-stock", label: "Low-stock items", format: "count", source: "inventory" },
  ],
};

export type InventoryHeadline = Awaited<ReturnType<typeof inventoryHeadline>>;

/** Products, pairs and low-stock sizes within the dashboard's scope. */
export async function loadInventoryHeadline(ctx: WorkspaceContext): Promise<InventoryHeadline | null> {
  if (!can(ctx, "inventory.view")) return null;
  const ids = dashboardScope(ctx).branchIds.map((id) => new Types.ObjectId(id));
  return inventoryHeadline(ctx, ids);
}

/** The headline figures for this role. Billing figures stay null until billing exists. */
export function loadMetrics(ctx: WorkspaceContext, stock: InventoryHeadline | null): Metric[] {
  const values: Record<string, number | undefined> = stock ? { products: stock.products, stock: stock.pairs, "low-stock": stock.low } : {};
  return METRICS[ctx.role].map((m) => ({ ...m, value: values[m.key] ?? null }));
}

/** The shop's time zone, for dates on the dashboard. */
export async function shopTimeZone(ctx: WorkspaceContext) {
  const shop = await Shop.findById(ctx.shop.id).select("preferences.timezone").lean();
  return shop?.preferences?.timezone || "Asia/Kolkata";
}

/** Branches in scope (owners: all; managers: assigned). Needs a reports permission, so not staff. */
export async function loadBranchOverview(ctx: WorkspaceContext): Promise<BranchRow[] | null> {
  if (!can(ctx, "reports.all") && !can(ctx, "reports.branch")) return null;
  return listBranches(ctx);
}

export type TeamSummary = {
  active: number;
  byRole: Record<Role, number>;
  deactivated: number;
  /** null when the member cannot manage invitations. */
  pendingInvitations: number | null;
  expiredInvitations: number | null;
};

export async function loadTeamSummary(ctx: WorkspaceContext): Promise<TeamSummary | null> {
  if (!can(ctx, "members.view")) return null;
  const canInvite = can(ctx, "invitations.manage");
  const [members, invitations] = await Promise.all([listMembers(ctx), canInvite ? listInvitations(ctx) : null]);
  const active = members.filter((m) => m.status === "active");
  const byRole: Record<Role, number> = { owner: 0, manager: 0, staff: 0 };
  for (const m of active) byRole[m.role] += 1;
  return {
    active: active.length,
    byRole,
    deactivated: members.length - active.length,
    pendingInvitations: invitations ? invitations.filter((i) => i.status === "pending").length : null,
    expiredInvitations: invitations ? invitations.filter((i) => i.status === "expired").length : null,
  };
}

export async function loadRecentActivity(ctx: WorkspaceContext, limit = 6): Promise<AuditRow[] | null> {
  if (!can(ctx, "audit.view")) return null;
  return listAudit(ctx, limit);
}

export type Notification = { id: string; title: string; detail: string; href: string };

/**
 * Things that need the member's attention, from data that exists today.
 * Stock and billing alerts join this list when those modules exist.
 */
export async function loadNotifications(ctx: WorkspaceContext): Promise<Notification[]> {
  const items: Notification[] = [];
  const base = `/w/${ctx.shop.slug}`;
  if (!ctx.currentBranch) {
    items.push({
      id: "no-branch",
      title: "You are not assigned to a branch",
      detail: "Ask the shop owner to assign you to a branch.",
      href: base,
    });
  }
  if (can(ctx, "invitations.manage")) {
    const invitations = await listInvitations(ctx);
    const pending = invitations.filter((i) => i.status === "pending").length;
    const expired = invitations.filter((i) => i.status === "expired").length;
    if (pending > 0) {
      items.push({
        id: "invites-pending",
        title: `${pending} ${pending === 1 ? "invitation is" : "invitations are"} waiting to be accepted`,
        detail: "Resend or revoke them from the Team page.",
        href: `${base}/team`,
      });
    }
    if (expired > 0) {
      items.push({
        id: "invites-expired",
        title: `${expired} ${expired === 1 ? "invitation has" : "invitations have"} expired`,
        detail: "Resend to give the person a new link.",
        href: `${base}/team`,
      });
    }
  }
  return items;
}

export type QuickAction = { key: string; label: string; href: string | null; icon: QuickActionIcon };
export type QuickActionIcon = "bill" | "return" | "product" | "stock" | "invite" | "branch" | "team" | "reports";

/**
 * Shortcuts for this role. `href: null` marks an action whose module is not
 * built yet; it is shown as unavailable, never as a working link.
 */
export function quickActionsFor(ctx: WorkspaceContext): QuickAction[] {
  const base = `/w/${ctx.shop.slug}`;
  const actions: QuickAction[] = [];
  if (can(ctx, "billing.operate")) actions.push({ key: "bill", label: "New bill", href: null, icon: "bill" });
  if (can(ctx, "returns.operate")) actions.push({ key: "return", label: "Process a return", href: null, icon: "return" });
  if (can(ctx, "products.manage")) actions.push({ key: "product", label: "Add a product", href: `${base}/products/new`, icon: "product" });
  else if (can(ctx, "inventory.manage")) actions.push({ key: "stock", label: "Update stock", href: `${base}/inventory`, icon: "stock" });
  else if (can(ctx, "inventory.view")) actions.push({ key: "stock", label: "Check stock", href: `${base}/products`, icon: "stock" });
  if (can(ctx, "invitations.manage")) actions.push({ key: "invite", label: "Invite a team member", href: `${base}/team`, icon: "invite" });
  if (can(ctx, "branches.manage")) actions.push({ key: "branch", label: "Add a branch", href: `${base}/branches`, icon: "branch" });
  else if (can(ctx, "members.view")) actions.push({ key: "team", label: "View your team", href: `${base}/team`, icon: "team" });
  return actions;
}

/** The last `days` calendar days in the shop's time zone, oldest first, for chart axes. */
export function recentDays(timeZone: string, days = 7) {
  const fmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", timeZone });
  const now = Date.now();
  return Array.from({ length: days }, (_, i) => fmt.format(new Date(now - (days - 1 - i) * 864e5)));
}
