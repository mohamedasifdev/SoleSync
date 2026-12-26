import "server-only";
import { Types } from "mongoose";
import { z } from "zod";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { SavedReport } from "@/models/SavedReport";
import { Shop } from "@/models/Shop";
import { allowedReport } from "./build";
import { cleanQuery, QUERY_KEYS } from "./scope";
import type { AnalyticsSettings } from "./settings";

/** Saved filters. Each member sees their own, and opening one runs the report with today's permissions. */

const MAX_SAVED = 50;
type Done = { ok: true; id: string; message: string } | { ok: false; message: string; field?: string };

export const saveReportSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/i).or(z.literal("")).default(""),
  name: z.string().trim().min(2, "Give it a name.").max(60, "Use up to 60 characters."),
  report: z.string().max(40),
  filters: z.record(z.string().max(20), z.string().max(80)).default({}),
});

export async function saveReport(ctx: WorkspaceContext, input: z.output<typeof saveReportSchema>): Promise<Done> {
  const def = allowedReport(ctx, input.report);
  if (!def) return { ok: false, message: "You cannot save this report." };
  const mine = { shopId: ctx.shop.id, userId: new Types.ObjectId(ctx.userId) };
  const values = { name: input.name, report: def.key, filters: cleanQuery(input.filters) as Record<string, string> };
  if (input.id) {
    const r = await SavedReport.updateOne({ ...mine, _id: new Types.ObjectId(input.id) }, { $set: values });
    return r.matchedCount ? { ok: true, id: input.id, message: `${input.name} is updated.` } : { ok: false, message: "This saved report was not found." };
  }
  if ((await SavedReport.countDocuments(mine)) >= MAX_SAVED) return { ok: false, message: `You can keep ${MAX_SAVED} saved reports. Delete one first.` };
  const doc = await SavedReport.create({ ...mine, ...values });
  return { ok: true, id: String(doc._id), message: `${input.name} is saved.` };
}

export async function renameReport(ctx: WorkspaceContext, id: string, name: string): Promise<Done> {
  const r = await SavedReport.updateOne({ shopId: ctx.shop.id, userId: new Types.ObjectId(ctx.userId), _id: new Types.ObjectId(id) }, { $set: { name } });
  return r.matchedCount ? { ok: true, id, message: "The name is changed." } : { ok: false, message: "This saved report was not found." };
}

export async function deleteReport(ctx: WorkspaceContext, id: string): Promise<Done> {
  const r = await SavedReport.deleteOne({ shopId: ctx.shop.id, userId: new Types.ObjectId(ctx.userId), _id: new Types.ObjectId(id) });
  return r.deletedCount ? { ok: true, id, message: "The saved report is deleted." } : { ok: false, message: "This saved report was not found." };
}

export async function savedReports(ctx: WorkspaceContext) {
  const rows = await SavedReport.find({ shopId: ctx.shop.id, userId: new Types.ObjectId(ctx.userId) }).sort({ updatedAt: -1 }).limit(MAX_SAVED).lean();
  return rows.map((r) => {
    const def = allowedReport(ctx, r.report);
    const q = new URLSearchParams();
    for (const k of QUERY_KEYS) if (r.filters?.[k]) q.set(k, r.filters[k]);
    q.set("saved", String(r._id));
    return { id: String(r._id), name: r.name, title: def?.title ?? "", period: r.filters?.period ?? "", from: r.filters?.from ?? "", to: r.filters?.to ?? "", branchId: r.filters?.branch ?? "", href: def ? `/w/${ctx.shop.slug}/reports/${def.key}?${q}` : null };
  });
}
export type SavedRow = Awaited<ReturnType<typeof savedReports>>[number];

export async function saveAnalytics(ctx: WorkspaceContext, settings: AnalyticsSettings): Promise<Done> {
  await Shop.updateOne({ _id: ctx.shop.id }, { $set: { analytics: settings } });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "report.settings_changed", targetType: "shop", targetId: String(ctx.shop.id), targetLabel: ctx.shop.displayName });
  return { ok: true, id: String(ctx.shop.id), message: "The stock rules are saved. Reports use them from now on." };
}
