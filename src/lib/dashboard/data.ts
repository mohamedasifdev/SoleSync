import "server-only";
import { listAudit, listBranches, type AuditRow, type BranchRow } from "@/lib/rbac/branches";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { roleSeesAllBranches, type Role } from "@/lib/rbac/permissions";
import { listInvitations, listMembers } from "@/lib/rbac/team";
import { inventoryHeadline } from "@/lib/inventory/stock";
import { pendingDevices } from "@/lib/offline/devices";
import { waitingReviews } from "@/lib/offline/review";
import { addDays } from "@/lib/purchases/constants";
import { salesFigures, waitingApprovals, type SalesFigures } from "@/lib/sales/queries";
import { Types } from "mongoose";
import { Shop } from "@/models/Shop";

/**
 * Dashboard data. Everything here is built from the member's authorized
 * context (src/lib/rbac/context.ts): queries are pinned to the shop and,
 * for managers and staff, to their branches. What a role may not see is
 * never loaded, not just hidden.
 *
 * Stock figures come from the inventory module and sales figures from the
 * recorded bills and returns (src/lib/sales/queries.ts); nothing is estimated.
 */

export type Metric = {
  key: string;
  label: string;
  value: number;
  format: "inr" | "count";
};

/** Which part of the shop the dashboard describes. */
export function dashboardScope(ctx: WorkspaceContext) {
  if (roleSeesAllBranches(ctx.role)) return { label: "All branches", branchIds: ctx.branches.map((b) => b.id) };
  return { label: ctx.currentBranch?.name ?? "No branch assigned", branchIds: ctx.currentBranch ? [ctx.currentBranch.id] : [] };
}

const METRICS: Record<Role, Omit<Metric, "value">[]> = {
  // Business-wide, including financial figures.
  owner: [
    { key: "sales-today", label: "Net sales today", format: "inr" },
    { key: "bills-today", label: "Bills today", format: "count" },
    { key: "pairs-today", label: "Pairs sold today", format: "count" },
    { key: "revenue-30", label: "Revenue, 30 days", format: "inr" },
    { key: "stock", label: "Pairs in stock", format: "count" },
    { key: "low-stock", label: "Low-stock items", format: "count" },
  ],
  // The current branch only.
  manager: [
    { key: "sales-today", label: "Net sales today", format: "inr" },
    { key: "bills-today", label: "Bills today", format: "count" },
    { key: "pairs-today", label: "Pairs sold today", format: "count" },
    { key: "stock", label: "Pairs in stock", format: "count" },
    { key: "low-stock", label: "Low-stock items", format: "count" },
  ],
  // Operational only: no revenue or business-wide figures.
  staff: [
    { key: "my-bills-today", label: "Your bills today", format: "count" },
    { key: "my-returns-today", label: "Your returns today", format: "count" },
    { key: "low-stock", label: "Low-stock items", format: "count" },
  ],
};

export type SalesOverview = { today: SalesFigures; month: SalesFigures };

/** Today and the last 30 days within the dashboard's scope. Not loaded for roles without reports. */
export async function loadSales(ctx: WorkspaceContext, today: string): Promise<SalesOverview | null> {
  if (!can(ctx, "sales.all")) return null;
  const { branchIds } = dashboardScope(ctx);
  const [day, month] = await Promise.all([salesFigures(ctx, { from: today, to: today }, branchIds), salesFigures(ctx, { from: addDays(today, -29), to: today }, branchIds)]);
  return { today: day, month };
}

export type InventoryHeadline = Awaited<ReturnType<typeof inventoryHeadline>>;

/** Products, pairs and low-stock sizes within the dashboard's scope. */
export async function loadInventoryHeadline(ctx: WorkspaceContext): Promise<InventoryHeadline | null> {
  if (!can(ctx, "inventory.view")) return null;
  const ids = dashboardScope(ctx).branchIds.map((id) => new Types.ObjectId(id));
  return inventoryHeadline(ctx, ids);
}

/** The headline figures for this role. */
export function metricsFor(ctx: WorkspaceContext, stock: InventoryHeadline | null, sales: SalesOverview | null, mine: { bills: number; returns: number } | null): Metric[] {
  const values: Record<string, number | undefined> = {
    stock: stock?.pairs,
    "low-stock": stock?.low,
    "sales-today": sales && sales.today.netPaise / 100,
    "bills-today": sales?.today.bills,
    "pairs-today": sales?.today.pairsSold,
    "revenue-30": sales && sales.month.revenuePaise / 100,
    "my-bills-today": mine?.bills,
    "my-returns-today": mine?.returns,
  } as Record<string, number | undefined>;
  return METRICS[ctx.role].map((m) => ({ ...m, value: values[m.key] ?? 0 }));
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
 * Things that need the member's attention.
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
  const approvals = await waitingApprovals(ctx);
  if (approvals > 0) {
    items.push({
      id: "approvals",
      title: `${approvals} ${approvals === 1 ? "discount is" : "discounts are"} waiting for approval`,
      detail: "The bill is held until someone decides.",
      href: `${base}/billing/held`,
    });
  }
  const [bills, counters] = await Promise.all([waitingReviews(ctx), pendingDevices(ctx)]);
  if (bills > 0) {
    items.push({
      id: "offline-bills",
      title: `${bills} offline ${bills === 1 ? "bill needs" : "bills need"} a decision`,
      detail: "The customer has paid, but the bill could not be recorded.",
      href: `${base}/offline/review`,
    });
  }
  if (counters > 0) {
    items.push({
      id: "offline-counters",
      title: `${counters} offline ${counters === 1 ? "counter is" : "counters are"} waiting for approval`,
      detail: "Approve or refuse under Offline billing.",
      href: `${base}/offline/counters`,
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

export type QuickAction = { key: string; label: string; href: string; icon: QuickActionIcon };
export type QuickActionIcon = "bill" | "return" | "product" | "stock" | "invite" | "branch" | "team" | "reports" | "voice";

/** Shortcuts for this role. Cashiers get returns only where the owner lets them take returns. */
export function quickActionsFor(ctx: WorkspaceContext, takesReturns = true, speaks = false): QuickAction[] {
  const base = `/w/${ctx.shop.slug}`;
  const actions: QuickAction[] = [];
  if (can(ctx, "billing.operate")) actions.push({ key: "bill", label: "New bill", href: `${base}/billing`, icon: "bill" });
  if (takesReturns && can(ctx, "returns.operate")) actions.push({ key: "return", label: "Process a return", href: `${base}/returns`, icon: "return" });
  if (can(ctx, "products.manage")) actions.push({ key: "product", label: "Add a product", href: `${base}/products/new`, icon: "product" });
  else if (can(ctx, "inventory.manage")) actions.push({ key: "stock", label: "Update stock", href: `${base}/inventory`, icon: "stock" });
  else if (can(ctx, "inventory.view")) actions.push({ key: "stock", label: "Check stock", href: `${base}/products`, icon: "stock" });
  if (can(ctx, "invitations.manage")) actions.push({ key: "invite", label: "Invite a team member", href: `${base}/team`, icon: "invite" });
  if (can(ctx, "branches.manage")) actions.push({ key: "branch", label: "Add a branch", href: `${base}/branches`, icon: "branch" });
  else if (can(ctx, "members.view")) actions.push({ key: "team", label: "View your team", href: `${base}/team`, icon: "team" });
  if (speaks) actions.push({ key: "voice", label: "Ask by voice", href: `${base}/assistant?voice=1`, icon: "voice" });
  return actions;
}
