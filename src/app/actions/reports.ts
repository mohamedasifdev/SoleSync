"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { objectIdString } from "@/lib/inventory/validation";
import { authorize, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { deleteReport, renameReport, saveAnalytics, saveReport, saveReportSchema } from "@/lib/reports/saved";
import { analyticsSchema } from "@/lib/reports/settings";

/** Saved reports and the stock rules. The figures themselves are never saved. */

export type ReportResult = { ok: boolean; message?: string; id?: string; fieldErrors?: Record<string, string | undefined> };

async function run<S extends z.ZodType>(slug: unknown, permission: Permission, schema: S, input: unknown, op: (ctx: WorkspaceContext, data: z.output<S>) => Promise<{ ok: boolean; message: string; id?: string }>): Promise<ReportResult> {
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
    console.error("[reports action]", error);
    return { ok: false, message: "Something went wrong while saving. Try again." };
  }
}

export async function saveReportAction(slug: string, input: unknown) {
  return run(slug, "workspace.view", saveReportSchema, input, saveReport);
}
export async function renameReportAction(slug: string, input: unknown) {
  return run(slug, "workspace.view", z.object({ id: objectIdString, name: saveReportSchema.shape.name }), input, (ctx, d) => renameReport(ctx, d.id, d.name));
}
export async function deleteReportAction(slug: string, id: string) {
  return run(slug, "workspace.view", z.object({ id: objectIdString }), { id }, (ctx, d) => deleteReport(ctx, d.id));
}
export async function saveAnalyticsAction(slug: string, input: unknown) {
  return run(slug, "reports.all", analyticsSchema, input, saveAnalytics);
}
