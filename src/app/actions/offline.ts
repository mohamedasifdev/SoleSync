"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { objectIdString } from "@/lib/inventory/validation";
import { changeDevice } from "@/lib/offline/devices";
import { decide } from "@/lib/offline/review";
import { saveOfflineSettings } from "@/lib/offline/settings";
import { offlineSettingsSchema } from "@/lib/offline/shared";
import { actorName } from "@/lib/purchases/common";
import { authorize, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";

/** Owner and manager actions for offline billing. What a counter itself does goes through /api/w/[slug]/offline. */
export type OfflineResult = { ok: boolean; message?: string; fieldErrors?: Record<string, string | undefined> };

async function run<S extends z.ZodType>(slug: unknown, permission: Permission, schema: S, input: unknown, op: (ctx: WorkspaceContext, data: z.output<S>, name: string) => Promise<{ ok: boolean; message: string }>): Promise<OfflineResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, permission);
    if (!auth.ok) return { ok: false, message: auth.message };
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message])) };
    const r = await op(auth.ctx, parsed.data, await actorName(auth.ctx));
    refresh();
    return r;
  } catch (error) {
    console.error("[offline action]", error);
    return { ok: false, message: "Something went wrong while saving. Try again; nothing will be recorded twice." };
  }
}

export async function saveOfflineSettingsAction(slug: string, input: unknown) {
  return run(slug, "offline.manage", offlineSettingsSchema, input, (ctx, d) => saveOfflineSettings(ctx, d));
}
export async function changeDeviceAction(slug: string, id: string, change: string) {
  return run(slug, "offline.manage", z.object({ id: objectIdString, change: z.enum(["approve", "revoke", "restore", "release"]) }), { id, change }, (ctx, d, name) => changeDevice(ctx, d.id, d.change, name));
}
export async function decideBillAction(slug: string, id: string, decision: string, note: string) {
  return run(slug, "offline.review", z.object({ id: objectIdString, decision: z.enum(["retry", "accept", "close"]), note: z.string().max(300) }), { id, decision, note }, (ctx, d, name) => decide(ctx, d.id, d.decision, d.note, name));
}
