"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { isBarcodeFormat, type BarcodeFormat } from "@/lib/barcodes/codes";
import { generateBatch, matchingIds, registerTypedBatch, type BarcodeFilters } from "@/lib/barcodes/overview";
import { addBarcode, barcodesOfProduct, removeBarcode, saveBarcodeGrid, type BarcodeView } from "@/lib/barcodes/registry";
import { approveCount, cancelCount, createCount, recheckEntry, recordEntries, removeEntry, sendBack, submitCount, type CountLine } from "@/lib/counts/counts";
import { countEntriesSchema, newCountSchema, reasonSchema, recheckSchema, removeEntrySchema, submitCountSchema } from "@/lib/counts/validation";
import { barcodeText, objectIdString } from "@/lib/inventory/validation";
import { LABEL_LIMITS } from "@/lib/labels/design";
import { createLabelJob, deleteTemplate, labelItems, saveTemplate, type LabelItems } from "@/lib/labels/jobs";
import { labelJobSchema, labelSourceSchema, templateSchema } from "@/lib/labels/validation";
import { authorize, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import type { Outcome } from "@/lib/rbac/team";
import { User } from "@/models/User";

/** Server actions for barcodes, labels and stock counts. Same order as everywhere: session, workspace, permission, input, then the shop-scoped service. */

export type BarcodeResult = {
  ok: boolean;
  message?: string;
  fieldErrors?: Record<string, string | undefined>;
  id?: string;
  /** Manufacturer barcode grid: what is wrong, by variant. */
  errors?: Record<string, string>;
  done?: number;
  remaining?: number;
  ids?: string[];
  codes?: BarcodeView[];
  lines?: CountLine[];
  refused?: { variantId: string; message: string }[];
  after?: string | null;
  conflicts?: number;
  labels?: LabelItems;
};
type Op = Outcome & Omit<BarcodeResult, "ok" | "message">;

async function run<T>(slug: unknown, permission: Permission, schema: z.ZodType<T>, input: unknown, op: (ctx: WorkspaceContext, data: T, name: string) => Promise<Op>, o: { label: string; quiet?: boolean }): Promise<BarcodeResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, permission);
    if (!auth.ok) return { ok: false, message: auth.message };
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const i of parsed.error.issues) fieldErrors[i.path.join(".")] ??= i.message;
      return { ok: false, fieldErrors, message: Object.values(fieldErrors)[0] ?? "Check the highlighted fields." };
    }
    const name = (await User.findById(auth.ctx.userId).select("name").lean())?.name ?? "";
    const r = await op(auth.ctx, parsed.data, name);
    if (!o.quiet && (r.ok || r.changed)) refresh();
    if (r.ok) return { ...r };
    const { field, changed: _changed, ...rest } = r;
    void _changed;
    return field ? { ...rest, fieldErrors: { [field]: r.message } } : rest;
  } catch (error) {
    console.error(`[barcode action] ${o.label}`, error);
    return { ok: false, message: "Something went wrong. Please try again." };
  }
}

const id = objectIdString;
const optionalId = z.union([id, z.literal("")]).optional();

// --- Barcodes ----------------------------------------------------------------------

export async function generateBarcodesAction(slug: string, input: { ids?: string[]; category?: string; brand?: string }) {
  // Quiet: the page calls this many times and refreshes itself once at the end.
  return run(slug, "barcodes.manage", z.object({ ids: z.array(id).max(LABEL_LIMITS.items).optional(), category: optionalId, brand: optionalId }), input, (ctx, d, name) => generateBatch(ctx, d, { id: ctx.userId, name }), { label: "generate", quiet: true });
}

export async function registerTypedAction(slug: string, after: string | null) {
  return run(slug, "barcodes.manage", id.nullable(), after, async (ctx, d, name) => {
    const r = await registerTypedBatch(ctx, d, { id: ctx.userId, name });
    return { ok: true, done: r.registered, conflicts: r.conflicts, after: r.after };
  }, { label: "register typed", quiet: true });
}

const formatInput = z.string().nullable().default(null).transform((v): BarcodeFormat | null => (isBarcodeFormat(v) ? v : null));
export async function addBarcodeAction(slug: string, input: { productId: string; variantId: string | null; code: string; format: string | null; source: "manual" | "scan" }) {
  return run(
    slug,
    "barcodes.manage",
    z.object({ productId: id, variantId: id.nullable(), code: z.string().trim().min(1, "Scan or type a barcode.").max(200), format: formatInput, source: z.enum(["manual", "scan"]) }),
    input,
    (ctx, d, name) => addBarcode(ctx, d, { id: ctx.userId, name }),
    { label: "add barcode" },
  );
}
export async function removeBarcodeAction(slug: string, barcodeId: string) {
  return run(slug, "barcodes.manage", id, barcodeId, removeBarcode, { label: "remove barcode" });
}
export async function saveBarcodeGridAction(slug: string, productId: string, cells: { variantId: string; code: string }[]) {
  return run(slug, "barcodes.manage", z.object({ productId: id, cells: z.array(z.object({ variantId: id, code: barcodeText })).max(800) }), { productId, cells }, (ctx, d, name) => saveBarcodeGrid(ctx, d.productId, d.cells, { id: ctx.userId, name }), { label: "barcode grid" });
}
export async function productBarcodesAction(slug: string, productId: string) {
  return run(slug, "inventory.view", id, productId, async (ctx, d) => ({ ok: true, codes: await barcodesOfProduct(ctx, d) }), { label: "read barcodes", quiet: true });
}

const text = z.string().max(80).optional();
export async function matchingVariantsAction(slug: string, filters: BarcodeFilters) {
  return run(slug, "labels.print", z.object({ q: text, category: text, brand: text, size: text, colour: text, branch: text, have: text, status: text }), filters, async (ctx, d) => ({ ok: true, ids: await matchingIds(ctx, d, LABEL_LIMITS.items) }), { label: "select all", quiet: true });
}

// --- Labels -------------------------------------------------------------------------

export async function createLabelJobAction(slug: string, input: unknown) {
  return run(slug, "labels.print", labelJobSchema, input, createLabelJob, { label: "label job", quiet: true });
}
/** What a label page can print: chosen items, a product, a receipt, or the stock of a branch. */
export async function labelItemsAction(slug: string, input: { source: unknown; branchId: string | null }) {
  return run(slug, "labels.print", z.object({ source: labelSourceSchema, branchId: id.nullable() }), input, async (ctx, d) => {
    const labels = await labelItems(ctx, d.source, d.branchId);
    return labels ? { ok: true, labels } : { ok: false, message: "Nothing to print was found here." };
  }, { label: "label items", quiet: true });
}
export async function saveTemplateAction(slug: string, input: unknown) {
  return run(slug, "labels.templates", templateSchema, input, saveTemplate, { label: "save design" });
}
export async function deleteTemplateAction(slug: string, templateId: string) {
  return run(slug, "labels.templates", id, templateId, deleteTemplate, { label: "delete design" });
}

// --- Stock counts --------------------------------------------------------------------

export async function createCountAction(slug: string, input: unknown) {
  return run(slug, "counts.manage", newCountSchema, input, createCount, { label: "create count", quiet: true });
}
export async function recordCountAction(slug: string, input: unknown) {
  return run(slug, "counts.manage", countEntriesSchema, input, (ctx, d, name) => recordEntries(ctx, d.id, d.entries, name), { label: "record count", quiet: true });
}
export async function removeCountEntryAction(slug: string, countId: string, variantId: string) {
  return run(slug, "counts.manage", removeEntrySchema, { id: countId, variantId }, (ctx, d) => removeEntry(ctx, d.id, d.variantId), { label: "remove count entry" });
}
export async function recheckCountAction(slug: string, countId: string, variantId: string, quantity: number) {
  return run(slug, "counts.manage", recheckSchema, { id: countId, variantId, quantity }, (ctx, d, name) => recheckEntry(ctx, d.id, d.variantId, d.quantity, name), { label: "recount" });
}
export async function submitCountAction(slug: string, input: { id: string; uncounted: "skip" | "zero"; note: string }) {
  return run(slug, "counts.manage", submitCountSchema, input, submitCount, { label: "submit count" });
}
export async function approveCountAction(slug: string, countId: string, reason: string) {
  return run(slug, "counts.approve", reasonSchema, { id: countId, reason }, (ctx, d, name) => approveCount(ctx, d.id, d.reason, name), { label: "approve count" });
}
export async function sendBackCountAction(slug: string, countId: string, reason: string) {
  return run(slug, "counts.approve", reasonSchema, { id: countId, reason }, (ctx, d, name) => sendBack(ctx, d.id, d.reason, name), { label: "send back count" });
}
export async function cancelCountAction(slug: string, countId: string, reason: string) {
  return run(slug, "counts.manage", reasonSchema, { id: countId, reason }, (ctx, d, name) => cancelCount(ctx, d.id, d.reason, name), { label: "cancel count" });
}
