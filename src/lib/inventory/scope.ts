import "server-only";
import { Types } from "mongoose";
import { can, type BranchSummary, type WorkspaceContext } from "@/lib/rbac/context";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";

/**
 * Which branches' stock a member may see, and which one they asked for.
 * Owners: every branch. Managers and staff: their assigned, active
 * branches. A requested branch outside that set falls back to "all of
 * mine", so a hand-edited URL never widens access.
 */
export type StockScope = {
  /** "all" or a branch id. */
  selected: string;
  branchIds: Types.ObjectId[];
  branches: BranchSummary[];
  label: string;
};

export function stockScope(ctx: WorkspaceContext, requested?: string | null): StockScope {
  const visible = roleSeesAllBranches(ctx.role) ? ctx.branches : ctx.branches.filter((b) => b.status === "active");
  const one = requested && requested !== "all" ? visible.find((b) => b.id === requested) : undefined;
  if (one) return { selected: one.id, branchIds: [new Types.ObjectId(one.id)], branches: visible, label: one.name };
  return {
    selected: "all",
    branchIds: visible.map((b) => new Types.ObjectId(b.id)),
    branches: visible,
    label: roleSeesAllBranches(ctx.role) ? "All branches" : visible.length === 1 ? visible[0].name : "Your branches",
  };
}

/** Branches where this member may change stock: active, and within their access. */
export function adjustableBranch(ctx: WorkspaceContext, branchId: string) {
  if (!can(ctx, "inventory.manage")) return null;
  return ctx.branches.find((b) => b.id === branchId && b.status === "active") ?? null;
}

export const canSeeCosts = (ctx: WorkspaceContext) => can(ctx, "inventory.costs");
