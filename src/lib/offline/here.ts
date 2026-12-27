import "server-only";
import { cookies } from "next/headers";
import { Types } from "mongoose";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { OfflineDevice } from "@/models/Offline";

export const deviceCookie = (shopId: Types.ObjectId | string, branchId: string) => `ss_counter_${String(shopId)}_${branchId}`;

/**
 * The offline counter this request comes from, or null. The cookie is only a
 * hint; the counter must be this member's own, at this branch and active. It
 * lets a prepared counter also sell its own set-aside pairs while online.
 */
export async function deviceHere(ctx: WorkspaceContext, branchId: string): Promise<Types.ObjectId | null> {
  const id = (await cookies()).get(deviceCookie(ctx.shop.id, branchId))?.value;
  if (!id || !Types.ObjectId.isValid(id)) return null;
  const device = await OfflineDevice.findOne({ _id: id, shopId: ctx.shop.id, userId: ctx.userId, branchId, status: "active" }).select("_id").lean();
  return device?._id ?? null;
}
