import "server-only";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Shop } from "@/models/Shop";
import { DEFAULT_OFFLINE, type OfflineSettings } from "./shared";

/** changedAt: when offline billing was last turned on or off, so a bill made before that is still accepted. */
export type StoredSettings = OfflineSettings & { changedAt: number };

export async function offlineSettings(shopId: WorkspaceContext["shop"]["id"]): Promise<StoredSettings> {
  const shop = await Shop.findById(shopId).select("offline").lean();
  return { ...DEFAULT_OFFLINE, changedAt: 0, ...((shop?.offline as Partial<StoredSettings> | null) ?? {}) };
}

export async function saveOfflineSettings(ctx: WorkspaceContext, input: OfflineSettings) {
  const before = await offlineSettings(ctx.shop.id);
  await Shop.updateOne({ _id: ctx.shop.id }, { offline: { ...input, changedAt: before.enabled === input.enabled ? before.changedAt : Date.now() } });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "offline.settings_changed", targetType: "shop", targetId: String(ctx.shop.id), targetLabel: ctx.shop.displayName, details: { ...input } });
  return { ok: true as const, message: input.enabled ? "Saved. Counters pick this up the next time they synchronize." : "Offline billing is off. A counter without internet keeps working until its authorization ends." };
}
