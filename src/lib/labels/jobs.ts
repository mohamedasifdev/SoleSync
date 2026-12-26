import "server-only";
import { Types } from "mongoose";
import { backfillInternal } from "@/lib/barcodes/backfill";
import { productQr } from "@/lib/barcodes/codes";
import { collections } from "@/lib/barcodes/registry";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import { audit } from "@/lib/rbac/audit";
import { branchScope, can, type WorkspaceContext } from "@/lib/rbac/context";
import type { Outcome } from "@/lib/rbac/team";
import { documentLogoUrl } from "@/lib/receipts/logo";
import { Brand } from "@/models/Brand";
import { Inventory } from "@/models/Inventory";
import { LabelPrint, LabelTemplate, type LabelPrintDoc } from "@/models/Labels";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { GoodsReceipt } from "@/models/Purchasing";
import { BUILT_IN_TEMPLATES, LABEL_LIMITS, labelDesignSchema, labelSheetSchema, pagesFor, sheetProblem, type LabelDesign, type LabelSheet, type Template } from "./design";
import type { LabelJob } from "./html";
import { layoutLabel, type LabelData } from "./layout";
import type { LabelJobInput, LabelSource, TemplateInput } from "./validation";

/**
 * Label jobs. A job says which labels, how many of each and in which design;
 * the server reads every text and price itself. Labels never change stock.
 */

const oid = (id: string) => new Types.ObjectId(id);
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

export type LabelItem = { variantId: string; productId: string; size: string; colour: string; colourHex: string; stock: number; /** How many to print, when the source says so (pairs received). */ copies: number | null; data: LabelData };
export type LabelItems = { source: { kind: LabelSource["kind"]; id: string; label: string }; branch: { id: string; name: string } | null; items: LabelItem[]; more: boolean };

const branchOf = (ctx: WorkspaceContext, id?: string | null) => ctx.branches.find((b) => b.id === id && b.status === "active") ?? ctx.currentBranch;

/** Label details of these variants, in product, colour and size order. Items of other shops are simply not found. */
async function itemsOf(ctx: WorkspaceContext, match: Record<string, unknown>, branchId: string | null, copies?: Map<string, number>) {
  const shopId = ctx.shop.id;
  const variants = await ProductVariant.find({ shopId, ...match }).limit(LABEL_LIMITS.items + 1).lean();
  const products = await Product.find({ shopId, _id: { $in: [...new Set(variants.map((v) => String(v.productId)))].map(oid) } }).select("name articleNumber brandId sizeSystem mrp sellingPrice colours").lean();
  const [brands, stock] = await Promise.all([
    Brand.find({ shopId, _id: { $in: products.flatMap((p) => (p.brandId ? [p.brandId] : [])) } }).select("name").lean(),
    branchId ? Inventory.find({ shopId, branchId: oid(branchId), variantId: { $in: variants.map((v) => v._id) } }).select("variantId quantity").lean() : [],
  ]);
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const brandOf = new Map(brands.map((b) => [String(b._id), b.name]));
  const qty = new Map(stock.map((s) => [String(s.variantId), s.quantity]));
  const colourAt = (v: (typeof variants)[number]) => (productOf.get(String(v.productId))?.colours ?? []).findIndex((c) => normalizeKey(c.name) === v.colourKey);
  const items = variants
    .filter((v) => productOf.has(String(v.productId)))
    .sort((a, b) => productOf.get(String(a.productId))!.articleNumber.localeCompare(productOf.get(String(b.productId))!.articleNumber) || colourAt(a) - colourAt(b) || compareSizes(a.size, b.size))
    .map((v): LabelItem => {
      const p = productOf.get(String(v.productId))!;
      const id = String(v._id);
      return {
        variantId: id,
        productId: String(p._id),
        size: v.size,
        colour: v.colour,
        colourHex: v.colourHex ?? "",
        stock: qty.get(id) ?? 0,
        copies: copies?.get(id) ?? null,
        data: {
          shopName: ctx.shop.displayName,
          productName: p.name,
          articleNumber: p.articleNumber,
          brand: p.brandId ? (brandOf.get(String(p.brandId)) ?? "") : "",
          sku: v.sku,
          size: v.size,
          sizeSystem: p.sizeSystem,
          colour: v.colour,
          mrpPaise: p.mrp,
          pricePaise: v.sellingPrice ?? p.sellingPrice,
          barcode: v.internalBarcode ?? "",
          qr: productQr(id),
        },
      };
    });
  return { items: items.slice(0, LABEL_LIMITS.items), more: items.length > LABEL_LIMITS.items };
}

/** What to offer for printing: chosen sizes, a product, the goods of a receipt, or everything in stock at a branch. */
export async function labelItems(ctx: WorkspaceContext, source: LabelSource, branchId?: string | null): Promise<LabelItems | null> {
  if (source.kind === "receipt") {
    if (!can(ctx, "purchases.view")) return null;
    const receipt = await GoodsReceipt.findOne({ _id: oid(source.id), ...branchScope(ctx) }).select("number branchId branchName status lines").lean();
    if (!receipt) return null;
    const accepted = new Map<string, number>();
    for (const l of receipt.lines) if (l.acceptedQty > 0) accepted.set(String(l.variantId), (accepted.get(String(l.variantId)) ?? 0) + l.acceptedQty);
    const branch = { id: String(receipt.branchId), name: ctx.branches.find((b) => b.id === String(receipt.branchId))?.name ?? "" };
    return { source: { kind: "receipt", id: source.id, label: receipt.number }, branch, ...(await itemsOf(ctx, { _id: { $in: [...accepted.keys()].map(oid) } }, branch.id, accepted)) };
  }
  const branch = branchOf(ctx, branchId);
  const at = branch ? { id: branch.id, name: branch.name } : null;
  if (source.kind === "product") {
    const product = await Product.findOne({ _id: oid(source.id), shopId: ctx.shop.id }).select("name articleNumber").lean();
    if (!product) return null;
    return { source: { kind: "product", id: source.id, label: `${product.articleNumber} ${product.name}` }, branch: at, ...(await itemsOf(ctx, { productId: product._id, status: "active" }, at?.id ?? null)) };
  }
  if (source.kind === "stock") {
    if (!branch) return null;
    const rows = await Inventory.find({ shopId: ctx.shop.id, branchId: oid(branch.id), quantity: { $gt: 0 } }).select("variantId quantity").sort({ lastMovementAt: -1 }).limit(LABEL_LIMITS.items + 1).lean();
    return { source: { kind: "stock", id: branch.id, label: `Stock at ${branch.name}` }, branch: at, ...(await itemsOf(ctx, { _id: { $in: rows.map((r) => r.variantId) } }, branch.id, new Map(rows.map((r) => [String(r.variantId), r.quantity])))) };
  }
  return { source: { kind: "selection", id: "", label: "Chosen items" }, branch: at, ...(await itemsOf(ctx, { _id: { $in: source.ids.map(oid) } }, at?.id ?? null)) };
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export async function createLabelJob(ctx: WorkspaceContext, input: LabelJobInput, actorName: string): Promise<Outcome & { id?: string }> {
  const shopId = ctx.shop.id;
  const existing = await LabelPrint.findOne({ shopId, requestKey: input.requestKey }).select("_id").lean();
  if (existing) return { ok: true, id: String(existing._id) };
  const { design, sheet } = input;
  const misfit = sheetProblem(design, sheet);
  if (misfit) return { ok: false, message: misfit };
  const cells = sheet.columns * sheet.rows;
  const start = sheet.paper === "a4" ? input.start : 1;
  if (start > cells) return { ok: false, field: "start", message: `This sheet has ${cells} labels. Start at 1 to ${cells}.` };
  const copies = new Map<string, number>();
  for (const l of input.lines) copies.set(l.variantId, (copies.get(l.variantId) ?? 0) + l.copies);
  const total = [...copies.values()].reduce((a, b) => a + b, 0);
  if (total > LABEL_LIMITS.labels) return { ok: false, message: `One job can have up to ${LABEL_LIMITS.labels.toLocaleString("en-IN")} labels; this has ${total.toLocaleString("en-IN")}. Print it in parts.` };

  const ids = [...copies.keys()].map(oid);
  // Items from before barcodes existed get theirs now, or the label would be empty.
  if (design.show.barcode) while ((await backfillInternal(collections(), { shopId, _id: { $in: ids } }, 500, { id: oid(ctx.userId), name: actorName }, "auto")).done > 0);
  const { items } = await itemsOf(ctx, { _id: { $in: ids } }, null);
  if (items.length !== copies.size) return { ok: false, message: "Some items were not found any more. Refresh and choose them again.", changed: true };
  const logoUrl = design.show.logo ? documentLogoUrl(ctx.shop.logoUrl) : null;
  for (const i of items) {
    const { problem } = layoutLabel(design, sheet, i.data, Boolean(logoUrl));
    if (problem) return { ok: false, message: problem };
  }
  // Only a source the member can open is recorded with the job.
  const source = input.source.kind === "selection" ? { kind: "selection" as const, id: "", label: "Chosen items" } : ((await labelItems(ctx, input.source as LabelSource, input.branchId))?.source ?? { kind: "selection" as const, id: "", label: "Chosen items" });
  const branch = branchOf(ctx, input.branchId);
  try {
    const job = await LabelPrint.create({
      shopId,
      requestKey: input.requestKey,
      branchId: branch ? oid(branch.id) : null,
      branchName: branch?.name ?? "",
      source,
      templateName: input.templateName,
      design,
      sheet: { ...sheet, start },
      shop: { name: ctx.shop.displayName, logoUrl },
      lines: items.map((i) => ({ variantId: i.variantId, copies: copies.get(i.variantId)!, data: i.data })),
      labels: total,
      pages: pagesFor(total, sheet, start),
      createdBy: oid(ctx.userId),
      createdByName: actorName,
    } as never);
    return { ok: true, id: String(job._id) };
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const again = await LabelPrint.findOne({ shopId, requestKey: input.requestKey }).select("_id").lean();
    return again ? { ok: true, id: String(again._id) } : { ok: false, message: "Try again." };
  }
}

/** Owners see every job; others the ones of their branches. */
const jobScope = (ctx: WorkspaceContext): Record<string, unknown> => (ctx.role === "owner" ? { shopId: ctx.shop.id } : { shopId: ctx.shop.id, $or: [{ createdBy: oid(ctx.userId) }, { branchId: { $in: ctx.branches.map((b) => oid(b.id)) } }] });

export async function openLabelJob(ctx: WorkspaceContext, id: string, how: "print" | "pdf"): Promise<LabelJob | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await LabelPrint.findOneAndUpdate({ _id: oid(id), ...jobScope(ctx) }, { $inc: how === "print" ? { printedCount: 1 } : { pdfCount: 1 } }, { returnDocument: "after" }).lean()) as LabelPrintDoc | null;
  if (!doc) return null;
  const { start, ...sheet } = doc.sheet as LabelSheet & { start: number };
  return { title: `Labels, ${doc.labels}`, design: doc.design as LabelDesign, sheet, start: start ?? 1, logoUrl: doc.shop?.logoUrl ?? null, lines: doc.lines.map((l) => ({ copies: l.copies, data: l.data as LabelData })) };
}

export type PrintRow = { id: string; at: string; by: string; branch: string; source: string; template: string; labels: number; items: number; pages: number; printed: number; pdfs: number; size: string; paper: string };

export async function labelHistory(ctx: WorkspaceContext, page = 1, size = 25) {
  const filter = jobScope(ctx);
  const [total, rows] = await Promise.all([
    LabelPrint.countDocuments(filter),
    LabelPrint.aggregate<Omit<LabelPrintDoc, "lines"> & { items: number }>([{ $match: filter }, { $sort: { createdAt: -1, _id: -1 } }, { $skip: (page - 1) * size }, { $limit: size }, { $set: { items: { $size: "$lines" } } }, { $unset: "lines" }]),
  ]);
  return {
    total,
    page,
    pages: Math.max(1, Math.ceil(total / size)),
    rows: rows.map((r): PrintRow => {
      const d = r.design as LabelDesign;
      return { id: String(r._id), at: r.createdAt.toISOString(), by: r.createdByName ?? "", branch: r.branchName ?? "", source: r.source?.label ?? "", template: r.templateName ?? "", labels: r.labels, items: r.items, pages: r.pages, printed: r.printedCount ?? 0, pdfs: r.pdfCount ?? 0, size: `${d.width} × ${d.height} mm`, paper: (r.sheet as LabelSheet).paper === "a4" ? "A4 sheet" : "Label roll" };
    }),
  };
}

/** The items and copies of an earlier job, to print again with today's prices. */
export async function jobLines(ctx: WorkspaceContext, id: string) {
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await LabelPrint.findOne({ _id: oid(id), ...jobScope(ctx) }).lean()) as LabelPrintDoc | null;
  if (!doc) return null;
  const { start: _start, ...sheet } = doc.sheet as LabelSheet & { start: number };
  void _start;
  return { copies: new Map(doc.lines.map((l) => [l.variantId, l.copies])), design: doc.design as LabelDesign, sheet };
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export async function listTemplates(ctx: WorkspaceContext): Promise<Template[]> {
  const saved = await LabelTemplate.find({ shopId: ctx.shop.id }).sort({ name: 1 }).lean();
  const own = saved.flatMap((t): Template[] => {
    // Skips a design this version can no longer read, instead of failing the page.
    const d = labelDesignSchema.safeParse(t.design);
    const s = labelSheetSchema.safeParse(t.sheet);
    return d.success && s.success ? [{ id: String(t._id), name: t.name, builtIn: false, isDefault: Boolean(t.isDefault), design: d.data, sheet: s.data }] : [];
  });
  return [...own, ...BUILT_IN_TEMPLATES];
}

export async function saveTemplate(ctx: WorkspaceContext, input: TemplateInput, actorName: string): Promise<Outcome & { id?: string }> {
  const misfit = sheetProblem(input.design, input.sheet);
  if (misfit) return { ok: false, message: misfit };
  const shopId = ctx.shop.id;
  const nameKey = normalizeKey(input.name);
  if (!input.id && (await LabelTemplate.countDocuments({ shopId })) >= LABEL_LIMITS.templates) return { ok: false, message: `You can save up to ${LABEL_LIMITS.templates} designs. Delete one first.` };
  const fields = { name: input.name, nameKey, design: input.design, sheet: input.sheet, isDefault: input.isDefault, updatedByName: actorName };
  let id: Types.ObjectId;
  try {
    if (input.id) {
      const r = await LabelTemplate.findOneAndUpdate({ _id: oid(input.id), shopId }, fields).select("_id").lean();
      if (!r) return { ok: false, message: "This design was deleted. Save it as a new one.", changed: true };
      id = r._id;
    } else id = (await LabelTemplate.create({ shopId, ...fields }))._id;
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, field: "name", message: "You already have a design with this name." };
    throw error;
  }
  if (input.isDefault) await LabelTemplate.updateMany({ shopId, _id: { $ne: id } }, { isDefault: false });
  await audit({ shopId, actorId: ctx.userId, action: "label.changed", targetType: "label", targetId: String(id), targetLabel: input.name, details: { change: `${input.id ? "changed" : "saved"} label design` } });
  return { ok: true, message: `${input.name} saved.`, id: String(id) };
}

export async function deleteTemplate(ctx: WorkspaceContext, id: string): Promise<Outcome> {
  const t = await LabelTemplate.findOneAndDelete({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!t) return { ok: true, message: "Already deleted." };
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "label.changed", targetType: "label", targetId: id, targetLabel: t.name, details: { change: "deleted label design" } });
  return { ok: true, message: `${t.name} deleted.` };
}
