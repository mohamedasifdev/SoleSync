import "server-only";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { Shop } from "@/models/Shop";
import { aiProvider } from "./provider";
import { aiSettingsOf, type AiSettings } from "./settings";
import type { AiErrorCode } from "./types";

export const aiSettings = async (shopId: WorkspaceContext["shop"]["id"]): Promise<AiSettings> => aiSettingsOf((await Shop.findById(shopId).select("ai").lean())?.ai);

/** Why this member cannot use the assistant, or null. */
export const closedFor = (ctx: WorkspaceContext, settings: AiSettings): Extract<AiErrorCode, "off" | "role"> | null =>
  !settings.enabled ? "off" : !can(ctx, "ai.use") || (ctx.role !== "owner" && !settings.roles.includes(ctx.role)) ? "role" : null;

/** Whether this member may speak with the assistant. It gives no other right: a spoken question passes the same checks as a typed one. */
export const mayUseVoice = (ctx: WorkspaceContext, settings: AiSettings) => settings.voice && !closedFor(ctx, settings) && (ctx.role === "owner" || settings.voiceRoles.includes(ctx.role));

export type AssistantState = "ready" | "off" | "role" | "not_configured";
export async function assistantState(ctx: WorkspaceContext): Promise<{ state: AssistantState; settings: AiSettings; company: string }> {
  const settings = await aiSettings(ctx.shop.id);
  const provider = aiProvider();
  return { settings, company: provider?.company ?? "", state: closedFor(ctx, settings) ?? (provider ? "ready" : "not_configured") };
}

// --- Old answers and lost permissions ---------------------------------------------------

/** Permissions that decide which figures an answer can hold. */
const DATA: readonly Permission[] = ["reports.all", "reports.branch", "reports.own", "sales.all", "sales.profit", "inventory.view", "inventory.costs", "expenses.view", "expenses.salaries", "purchases.view", "purchases.costs", "purchases.finance", "customers.totals", "offline.review", "offline.use", "intelligence.view"];
export type Access = { permissions: string[]; branches: string[] };
export const accessOf = (ctx: WorkspaceContext): Access => ({ permissions: DATA.filter((p) => can(ctx, p)), branches: ctx.branches.map((b) => b.id) });
/** Someone who has lost a permission or branch since can no longer read what was answered with it. */
export const stillAllowed = (ctx: WorkspaceContext, a: Access | null) => !a || (a.permissions.every((p) => can(ctx, p as Permission)) && a.branches.every((id) => ctx.branches.some((b) => b.id === id)));
export const joinAccess = (list: (Access | null)[]): Access | null => {
  const some = list.filter((a) => a !== null);
  return some.length ? { permissions: [...new Set(some.flatMap((a) => a.permissions))], branches: [...new Set(some.flatMap((a) => a.branches))] } : null;
};
