import "server-only";
import { Types } from "mongoose";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import type { Outcome } from "@/lib/rbac/team";
import { Barcode, type BarcodeDoc } from "@/models/Barcode";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { reserveInternal } from "./backfill";
import { canonicalKey, cleanScan, codeProblem, detectFormat, formatLabel, readQr, typingProblem, writtenForms, type BarcodeFormat } from "./codes";

/**
 * Which code belongs to which item. Every write goes through here, so the
 * registry and the variant's own `barcode` field cannot disagree. All queries
 * are pinned to the shop; a barcode of one shop says nothing about another.
 */

const oid = (id: string) => new Types.ObjectId(id);
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;
export const collections = () => ({ variants: ProductVariant.collection as never, barcodes: Barcode.collection as never });

export type BarcodeSource = BarcodeDoc["source"];
export type Actor = { id: string; name: string };

/** Reserves internal barcodes for variants that are about to be inserted. */
export const reserveForNew = (items: { _id: Types.ObjectId; shopId: Types.ObjectId; productId: Types.ObjectId; itemCode: number }[]) => reserveInternal(collections(), items as never, "auto", { id: null, name: "" });

/** The insert of those variants failed: nothing was ever printed with these numbers. */
export const cancelReservation = (shopId: Types.ObjectId, variantIds: Types.ObjectId[]) => Barcode.deleteMany({ shopId, variantId: { $in: variantIds }, kind: "internal" });

/**
 * Variants (or a whole product) were deleted. Their own numbers are kept as
 * retired, since labels with them may still exist; the makers' barcodes are
 * free to be linked again.
 */
export async function releaseBarcodes(shopId: Types.ObjectId, of: { variantIds: Types.ObjectId[] } | { productId: Types.ObjectId }) {
  const match = "productId" in of ? { shopId, productId: of.productId } : { shopId, variantId: { $in: of.variantIds } };
  await Barcode.deleteMany({ ...match, kind: "manufacturer" });
  await Barcode.updateMany({ ...match, kind: "internal" }, { status: "retired" });
}

// ---------------------------------------------------------------------------
// Checking a manufacturer's barcode
// ---------------------------------------------------------------------------

/** "OX-101 Classic Oxford, Black, size 8" for messages. Works for a whole product too. */
async function describe(shopId: Types.ObjectId, productId: Types.ObjectId, variantId: Types.ObjectId | null) {
  const [p, v] = await Promise.all([Product.findOne({ _id: productId, shopId }).select("name articleNumber").lean(), variantId ? ProductVariant.findOne({ _id: variantId, shopId }).select("size colour").lean() : null]);
  if (!p) return "a deleted item";
  return `${p.articleNumber} ${p.name}${v ? `, ${v.colour}, size ${v.size}` : variantId ? "" : " (all sizes)"}`;
}

export type CodeCheck = { ok: true; code: string; key: string; format: BarcodeFormat; already: boolean } | { ok: false; message: string; conflict?: boolean };

/** Can this code be linked to this item? Says whose it is when it cannot. `byHand`: typed, so look for a mistyped digit. */
export async function checkCode(shopId: Types.ObjectId, raw: string, format: BarcodeFormat | null, target: { productId: Types.ObjectId; variantId: Types.ObjectId | null }, byHand = false): Promise<CodeCheck> {
  const code = cleanScan(raw);
  if (readQr(code)) return { ok: false, message: "This is a QR code, not a manufacturer's barcode." };
  const as = format ?? detectFormat(code);
  const problem = codeProblem(code, as) ?? (byHand && !format ? typingProblem(code) : null);
  if (problem) return { ok: false, message: problem };
  const key = canonicalKey(code, as);
  const [row, bySku, typed] = await Promise.all([
    Barcode.findOne({ shopId, key }).lean(),
    ProductVariant.findOne({ shopId, sku: code.toUpperCase() }).select("productId").lean(),
    ProductVariant.find({ shopId, barcode: { $in: writtenForms(key) } }).select("productId").lean(),
  ]);
  if (row) {
    const mine = row.kind === "manufacturer" && String(row.productId) === String(target.productId) && String(row.variantId ?? "") === String(target.variantId ?? "");
    if (mine) return { ok: true, code, key, format: as, already: true };
    if (row.kind === "internal") {
      return { ok: false, conflict: true, message: row.status === "retired" ? `${code} was the shop's own barcode of a deleted item, so it is not used again.` : `${code} is the shop's own barcode of ${await describe(shopId, row.productId, row.variantId ?? null)}.` };
    }
    return { ok: false, conflict: true, message: `${code} is already linked to ${await describe(shopId, row.productId, row.variantId ?? null)}. Remove it there first if that is wrong.` };
  }
  if (bySku) return { ok: false, conflict: true, message: `${code} is the SKU of ${await describe(shopId, bySku.productId, bySku._id)}.` };
  const other = typed.find((v) => String(v._id) !== String(target.variantId ?? ""));
  if (other) return { ok: false, conflict: true, message: `${code} is already the barcode of ${await describe(shopId, other.productId, other._id)}.` };
  return { ok: true, code, key, format: as, already: false };
}

/** Checks barcodes typed on the product form before anything is saved. Keys are the caller's. */
export async function checkMany(shopId: Types.ObjectId, productId: Types.ObjectId | null, list: { at: string; code: string; variantId: Types.ObjectId | null }[]) {
  const errors: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const { at, code, variantId } of list) {
    // For a product that does not exist yet, an id that matches nothing.
    const check = await checkCode(shopId, code, null, { productId: productId ?? new Types.ObjectId(), variantId: variantId ?? new Types.ObjectId() }, true);
    if (!check.ok) errors[at] = check.message;
    else if (seen.has(check.key)) errors[at] = "This barcode is on two sizes here. Each size needs its own.";
    else seen.set(check.key, at);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Linking and unlinking
// ---------------------------------------------------------------------------

type Target = { shopId: Types.ObjectId; productId: Types.ObjectId; variantId: Types.ObjectId | null };

export async function link(t: Target, raw: string, format: BarcodeFormat | null, actor: Actor, source: BarcodeSource): Promise<{ ok: true; row: Pick<BarcodeDoc, "code" | "format">; already: boolean } | { ok: false; message: string; conflict?: boolean }> {
  const check = await checkCode(t.shopId, raw, format, t, source === "manual");
  if (!check.ok) return check;
  if (!check.already) {
    try {
      await Barcode.create({ shopId: t.shopId, code: check.code, key: check.key, kind: "manufacturer", format: check.format, productId: t.productId, variantId: t.variantId, source, createdBy: oid(actor.id), createdByName: actor.name });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      // Someone linked it between the check and the write: report whose it is now.
      const again = await checkCode(t.shopId, raw, format, t);
      if (!again.ok) return again;
    }
  }
  return { ok: true, row: { code: check.code, format: check.format }, already: check.already };
}

/**
 * Sets the item's main manufacturer barcode (the one on its form and in CSV
 * files). "" removes it. Other codes of the item stay.
 */
export async function setMainBarcode(t: Target & { variantId: Types.ObjectId }, raw: string, actor: Actor, source: BarcodeSource): Promise<{ ok: true; changed: boolean } | { ok: false; message: string }> {
  const variant = await ProductVariant.findOne({ _id: t.variantId, shopId: t.shopId }).select("barcode barcodeIssue").lean();
  if (!variant) return { ok: false, message: "This size and colour was not found." };
  const code = cleanScan(raw);
  const old = variant.barcode ?? "";
  if (code === old && variant.barcodeIssue !== "conflict" && (!code || (await Barcode.exists({ shopId: t.shopId, variantId: t.variantId, key: canonicalKey(code, detectFormat(code)) })))) return { ok: true, changed: false };
  if (code) {
    const linked = await link(t, code, null, actor, source);
    if (!linked.ok) return linked;
  }
  try {
    await ProductVariant.updateOne({ _id: t.variantId, shopId: t.shopId }, { barcode: code, barcodeIssue: "" });
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, message: "Another item in your shop already has this barcode." };
    throw error;
  }
  if (old && old !== code) {
    const oldKey = canonicalKey(old, detectFormat(old));
    if (!code || canonicalKey(code, detectFormat(code)) !== oldKey) await Barcode.deleteOne({ shopId: t.shopId, variantId: t.variantId, kind: "manufacturer", key: oldKey });
  }
  return { ok: true, changed: true };
}

async function findTarget(ctx: WorkspaceContext, productId: string, variantId: string | null) {
  const product = await Product.findOne({ _id: oid(productId), shopId: ctx.shop.id }).select("name articleNumber status").lean();
  if (!product) return null;
  const variant = variantId ? await ProductVariant.findOne({ _id: oid(variantId), productId: product._id, shopId: ctx.shop.id }).select("size colour barcode").lean() : null;
  if (variantId && !variant) return null;
  return { product, variant, label: `${product.articleNumber}${variant ? ` ${variant.colour} size ${variant.size}` : " (all sizes)"}` };
}

/** Links a manufacturer barcode to an item, or to a whole product (variantId null). */
export async function addBarcode(ctx: WorkspaceContext, input: { productId: string; variantId: string | null; code: string; format: BarcodeFormat | null; source: "manual" | "scan" }, actor: Actor): Promise<Outcome> {
  const target = await findTarget(ctx, input.productId, input.variantId);
  if (!target) return { ok: false, message: "This item was not found." };
  const t = { shopId: ctx.shop.id, productId: target.product._id, variantId: target.variant?._id ?? null };
  const linked = await link(t, input.code, input.format, actor, input.source);
  if (!linked.ok) return { ok: false, field: "code", message: linked.message };
  if (linked.already) return { ok: true, message: `${linked.row.code} was already linked to this item.` };
  // The first one becomes the main barcode shown on the product and in exports.
  if (target.variant && !target.variant.barcode) await ProductVariant.updateOne({ _id: target.variant._id, shopId: ctx.shop.id, barcode: { $in: ["", null] } }, { barcode: linked.row.code }).catch((e) => !isDuplicate(e) && Promise.reject(e));
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "barcode.changed", targetType: "product", targetId: input.productId, targetLabel: target.label, details: { change: `linked barcode ${linked.row.code} to`, code: linked.row.code, format: linked.row.format, variantId: input.variantId } });
  return { ok: true, message: `${linked.row.code} (${formatLabel(linked.row.format)}) linked to ${target.label}.` };
}

/** Takes a manufacturer barcode off its item, so a wrong link can be corrected. Internal barcodes cannot be removed. */
export async function removeBarcode(ctx: WorkspaceContext, barcodeId: string): Promise<Outcome> {
  const row = await Barcode.findOne({ _id: oid(barcodeId), shopId: ctx.shop.id }).lean();
  if (!row) return { ok: false, message: "This barcode was already removed.", changed: true };
  if (row.kind === "internal") return { ok: false, message: "The shop's own barcode stays with its item, because it may already be printed." };
  await Barcode.deleteOne({ _id: row._id, shopId: ctx.shop.id, kind: "manufacturer" });
  if (row.variantId) await ProductVariant.updateOne({ _id: row.variantId, shopId: ctx.shop.id, barcode: { $in: [row.code, ...writtenForms(row.key)] } }, { barcode: "", barcodeIssue: "" });
  await retryConflicts(ctx.shop.id, row.key);
  const label = await describe(ctx.shop.id, row.productId, row.variantId ?? null);
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "barcode.changed", targetType: "product", targetId: String(row.productId), targetLabel: label, details: { change: `removed barcode ${row.code} from`, code: row.code, variantId: row.variantId ? String(row.variantId) : null } });
  return { ok: true, message: `${row.code} removed from ${label}.` };
}

/** A number became free: if exactly one flagged item was waiting for it, that item now holds it. */
async function retryConflicts(shopId: Types.ObjectId, key: string) {
  const waiting = await ProductVariant.find({ shopId, barcodeIssue: "conflict", barcode: { $in: writtenForms(key) } }).select("productId barcode").limit(2).lean();
  if (waiting.length !== 1) return;
  const [v] = waiting;
  await setMainBarcode({ shopId, productId: v.productId, variantId: v._id }, v.barcode, { id: String(v._id), name: "" }, "backfill");
}

/** Saves the main barcodes of several sizes of one product at once (the size and colour grid). */
export async function saveBarcodeGrid(ctx: WorkspaceContext, productId: string, cells: { variantId: string; code: string }[], actor: Actor): Promise<Outcome & { errors?: Record<string, string> }> {
  const target = await findTarget(ctx, productId, null);
  if (!target) return { ok: false, message: "This product was not found." };
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, productId: target.product._id, _id: { $in: cells.map((c) => oid(c.variantId)) } }).select("barcode").lean();
  const current = new Map(variants.map((v) => [String(v._id), v.barcode ?? ""]));
  const changes = cells.filter((c) => current.has(c.variantId) && current.get(c.variantId) !== cleanScan(c.code));
  if (!changes.length) return { ok: true, message: "No barcode was changed." };
  const errors: Record<string, string> = {};
  let saved = 0;
  // Emptied cells first, so a number can move from one size to another in one go.
  for (const c of [...changes].sort((a, b) => Number(Boolean(a.code.trim())) - Number(Boolean(b.code.trim())))) {
    const r = await setMainBarcode({ shopId: ctx.shop.id, productId: target.product._id, variantId: oid(c.variantId) }, c.code, actor, "manual");
    if (r.ok) saved += Number(r.changed);
    else errors[c.variantId] = r.message;
  }
  if (saved) await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "barcode.changed", targetType: "product", targetId: productId, targetLabel: `${target.product.articleNumber} ${target.product.name}`, details: { change: `saved ${saved} manufacturer ${saved === 1 ? "barcode" : "barcodes"} of`, sizes: saved } });
  const wrong = Object.keys(errors).length;
  if (wrong) return { ok: false, changed: saved > 0, errors, message: `${saved ? `${saved} saved. ` : ""}${wrong} ${wrong === 1 ? "barcode needs" : "barcodes need"} your attention.` };
  return { ok: true, message: `${saved} ${saved === 1 ? "barcode" : "barcodes"} saved.` };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export type BarcodeView = { id: string; code: string; kind: "internal" | "manufacturer"; format: string; variantId: string | null; status: "active" | "retired"; source: string; by: string; at: string };

const view = (b: BarcodeDoc): BarcodeView => ({
  id: String(b._id),
  code: b.code,
  kind: b.kind,
  format: b.format,
  variantId: b.variantId ? String(b.variantId) : null,
  status: b.status,
  source: b.source,
  by: b.createdByName ?? "",
  at: b.createdAt.toISOString(),
});

export async function barcodesOfProduct(ctx: WorkspaceContext, productId: string): Promise<BarcodeView[]> {
  if (!Types.ObjectId.isValid(productId)) return [];
  const rows = await Barcode.find({ shopId: ctx.shop.id, productId: oid(productId), status: "active" }).sort({ kind: 1, createdAt: 1 }).lean();
  return rows.map((r) => view(r as BarcodeDoc));
}
