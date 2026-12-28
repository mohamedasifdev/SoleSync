"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/rate-limit";
import { connectDB } from "@/lib/db";
import { setAlert } from "@/lib/intelligence/alerts";
import { runForecast } from "@/lib/intelligence/run";
import { addEvent, removeEvent, savePictures, savePlan } from "@/lib/intelligence/save";
import { eventSchema, planSchema } from "@/lib/intelligence/settings";
import { objectIdString } from "@/lib/inventory/validation";
import { actorName } from "@/lib/purchases/common";
import { authorize, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { forgetPictures } from "@/lib/visual";

/** Calculate, answer an alert, change the buying rules. None of these touches a bill, stock, a purchase or a price. */

export type IntelResult = { ok: boolean; message?: string; fieldErrors?: Record<string, string | undefined> };

async function run<S extends z.ZodType>(slug: unknown, permission: Permission, schema: S, input: unknown, op: (ctx: WorkspaceContext, data: z.output<S>) => Promise<{ ok: boolean; message: string }>): Promise<IntelResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, permission);
    if (!auth.ok) return { ok: false, message: auth.message };
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
      return { ok: false, fieldErrors, message: parsed.error.issues[0]?.message ?? "Check the highlighted fields." };
    }
    const r = await op(auth.ctx, parsed.data);
    if (r.ok) refresh();
    return r;
  } catch (error) {
    console.error("[intelligence action]", error);
    return { ok: false, message: "Something went wrong. Try again." };
  }
}

/** visit: only when there is none from the last 20 hours. */
export async function calculateAction(slug: string, trigger: "manual" | "visit"): Promise<IntelResult> {
  return run(slug, "intelligence.view", z.enum(["manual", "visit"]), trigger, async (ctx, t) => {
    if (t === "manual") {
      const limit = await rateLimit("forecast", String(ctx.shop.id));
      if (!limit.ok) return { ok: false, message: `The forecast was calculated several times already. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.` };
    }
    const { ok, message } = await runForecast(ctx.shop.id, t, { id: ctx.userId, name: await actorName(ctx) });
    return { ok, message };
  });
}

export async function setAlertAction(slug: string, id: string, status: "open" | "acknowledged" | "dismissed" | "resolved") {
  return run(slug, "intelligence.view", z.object({ id: objectIdString, status: z.enum(["open", "acknowledged", "dismissed", "resolved"]) }), { id, status }, async (ctx, d) => setAlert(ctx, d.id, d.status, await actorName(ctx)));
}

export async function savePlanAction(slug: string, input: unknown) {
  return run(slug, "intelligence.manage", planSchema, input, savePlan);
}
export async function addEventAction(slug: string, input: unknown) {
  return run(slug, "intelligence.manage", eventSchema, input, addEvent);
}
export async function removeEventAction(slug: string, id: string) {
  return run(slug, "intelligence.manage", z.string().regex(/^[a-f0-9]{16}$/), id, removeEvent);
}
/** The owner's yes to preparing the shop's product pictures, or taking it back, which deletes what was prepared. */
export async function picturesAction(slug: string, on: boolean) {
  return run(slug, "intelligence.manage", z.boolean(), on, async (ctx, yes) => {
    const r = await savePictures(ctx, yes);
    if (!yes) await forgetPictures(ctx);
    return r;
  });
}
