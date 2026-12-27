import "server-only";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Shop } from "@/models/Shop";
import { aiSettings } from "./access";
import type { AiSettings } from "./settings";
import { applyRetention } from "./store";

export async function saveAiSettings(ctx: WorkspaceContext, input: AiSettings) {
  const before = await aiSettings(ctx.shop.id);
  await Shop.updateOne({ _id: ctx.shop.id }, { ai: input });
  if (before.retentionDays !== input.retentionDays) await applyRetention(ctx, input.retentionDays);
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "ai.settings_changed", targetType: "shop", targetId: String(ctx.shop.id), targetLabel: ctx.shop.displayName, details: { ...input } });
  return { ok: true as const, message: input.enabled ? "Saved. The assistant follows these settings from the next question." : "Saved. The assistant is off for this shop." };
}
