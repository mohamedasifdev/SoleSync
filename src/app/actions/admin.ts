"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { setShopStatus, setUserStatus } from "@/lib/rbac/admin";
import { superAdminId } from "@/lib/rbac/platform";
import { objectId } from "@/lib/rbac/validation";
import type { ActionResult } from "./workspace";

const input = z.object({ id: objectId, active: z.boolean() });

async function run(raw: unknown, op: (adminId: string, id: string, active: boolean) => ReturnType<typeof setShopStatus>): Promise<ActionResult> {
  try {
    await connectDB();
    const adminId = await superAdminId();
    if (!adminId) return { ok: false, message: "You do not have permission to do that." };
    const parsed = input.safeParse(raw);
    if (!parsed.success) return { ok: false, message: "Invalid request." };
    const outcome = await op(adminId, parsed.data.id, parsed.data.active);
    if (outcome.ok) refresh();
    return { ok: outcome.ok, message: outcome.message };
  } catch (error) {
    console.error("[admin action]", error);
    return { ok: false, message: "Something went wrong. Please try again." };
  }
}

export async function setShopStatusAction(shopId: string, active: boolean) {
  return run({ id: shopId, active }, setShopStatus);
}

export async function setUserStatusAction(userId: string, active: boolean) {
  return run({ id: userId, active }, setUserStatus);
}
