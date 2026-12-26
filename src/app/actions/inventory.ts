"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { connectDB } from "@/lib/db";
import {
  addDefaultCategories,
  createBrand,
  createCategory,
  deleteBrand,
  deleteCategory,
  renameBrand,
  renameCategory,
  setBrandStatus,
  setCategoryStatus,
} from "@/lib/inventory/catalog";
import { previewImport, readImportFile, runImport, type ImportIssue, type ImportPreview } from "@/lib/inventory/importer";
import { discardPendingImage } from "@/lib/inventory/media";
import {
  createProduct,
  deleteProduct,
  duplicateProduct,
  searchVariantsAtBranch,
  setProductStatus,
  updateProduct,
  updateVariant,
  type VariantPick,
} from "@/lib/inventory/products";
import { adjustScanned, adjustStock, setThresholds, transferStock } from "@/lib/inventory/stock";
import {
  adjustmentSchema,
  nameSchema,
  objectIdString,
  openingStockSchema,
  productSchema,
  scanAdjustmentSchema,
  thresholdSchema,
  transferSchema,
  variantUpdateSchema,
} from "@/lib/inventory/validation";
import { authorize, type Denial, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import type { Outcome } from "@/lib/rbac/team";
import { User } from "@/models/User";

/**
 * Product and inventory server actions. Each authorizes from the session
 * and the workspace slug, checks the permission for the action (and, in
 * the service, the branch), validates its input with the shared schemas,
 * then calls the shop-scoped service.
 */

export type InventoryResult = { ok: boolean; message?: string; fieldErrors?: Record<string, string | undefined>; productId?: string; id?: string };

const FAILED: InventoryResult = { ok: false, message: "Something went wrong. Please try again." };
const denied = (d: Denial): InventoryResult => ({ ok: false, message: d.message });

async function actorName(ctx: WorkspaceContext) {
  return (await User.findById(ctx.userId).select("name").lean())?.name ?? "";
}

function fromOutcome(o: Outcome & { productId?: string; id?: string; fieldErrors?: Record<string, string> }): InventoryResult {
  if (o.ok) {
    refresh();
    return { ok: true, message: o.message, productId: o.productId, id: o.id };
  }
  if (o.changed) refresh();
  if (o.fieldErrors) return { ok: false, message: o.message, fieldErrors: o.fieldErrors, productId: o.productId };
  return o.field ? { ok: false, message: o.message, fieldErrors: { [o.field]: o.message }, productId: o.productId } : { ok: false, message: o.message, productId: o.productId };
}

async function run<T>(
  slug: unknown,
  permission: Permission,
  schema: z.ZodType<T>,
  input: unknown,
  op: (ctx: WorkspaceContext, data: T) => Promise<Outcome & { productId?: string; id?: string }>,
  label: string,
): Promise<InventoryResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, permission);
    if (!auth.ok) return denied(auth);
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, fieldErrors: errorsOf(parsed.error), message: "Check the highlighted fields." };
    return fromOutcome(await op(auth.ctx, parsed.data));
  } catch (error) {
    console.error(`[inventory action] ${label}`, error);
    return FAILED;
  }
}

const id = objectIdString;

/** Field errors keyed by the form field, also for nested inputs ({ product: {...} }, { data: {...} }). */
function errorsOf(error: z.ZodError) {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const [head, next] = issue.path;
    const key = String((head === "product" || head === "data") && next !== undefined ? next : (head ?? "form"));
    out[key] ??= issue.message;
  }
  return out;
}

// --- Categories and brands ---------------------------------------------------------

export async function createCategoryAction(slug: string, input: { name: string; parentId?: string | null }) {
  return run(slug, "products.manage", nameSchema.extend({ parentId: id.nullable().default(null) }), input, (ctx, d) => createCategory(ctx, d.name, d.parentId), "create category");
}
export async function renameCategoryAction(slug: string, categoryId: string, input: { name: string }) {
  return run(slug, "products.manage", nameSchema.extend({ id }), { ...input, id: categoryId }, (ctx, d) => renameCategory(ctx, d.id, d.name), "rename category");
}
export async function setCategoryStatusAction(slug: string, categoryId: string, archived: boolean) {
  return run(slug, "products.manage", z.object({ id, archived: z.boolean() }), { id: categoryId, archived }, (ctx, d) => setCategoryStatus(ctx, d.id, d.archived), "category status");
}
export async function deleteCategoryAction(slug: string, categoryId: string) {
  return run(slug, "products.manage", id, categoryId, deleteCategory, "delete category");
}
export async function addDefaultCategoriesAction(slug: string) {
  return run(slug, "products.manage", z.undefined(), undefined, (ctx) => addDefaultCategories(ctx), "default categories");
}
export async function createBrandAction(slug: string, input: { name: string }) {
  return run(slug, "products.manage", nameSchema, input, (ctx, d) => createBrand(ctx, d.name), "create brand");
}
export async function renameBrandAction(slug: string, brandId: string, input: { name: string }) {
  return run(slug, "products.manage", nameSchema.extend({ id }), { ...input, id: brandId }, (ctx, d) => renameBrand(ctx, d.id, d.name), "rename brand");
}
export async function setBrandStatusAction(slug: string, brandId: string, archived: boolean) {
  return run(slug, "products.manage", z.object({ id, archived: z.boolean() }), { id: brandId, archived }, (ctx, d) => setBrandStatus(ctx, d.id, d.archived), "brand status");
}
export async function deleteBrandAction(slug: string, brandId: string) {
  return run(slug, "products.manage", id, brandId, deleteBrand, "delete brand");
}

// --- Products ------------------------------------------------------------------------

export async function createProductAction(slug: string, input: { product: unknown; opening: unknown }) {
  return run(
    slug,
    "products.manage",
    z.object({ product: productSchema, opening: openingStockSchema }),
    input,
    async (ctx, d) => createProduct(ctx, d.product, d.opening, await actorName(ctx)),
    "create product",
  );
}

export async function updateProductAction(slug: string, productId: string, product: unknown) {
  return run(slug, "products.manage", z.object({ id, product: productSchema }), { id: productId, product }, async (ctx, d) => updateProduct(ctx, d.id, d.product, await actorName(ctx)), "update product");
}

export async function duplicateProductAction(slug: string, productId: string, input: { articleNumber: string; name: string }) {
  return run(
    slug,
    "products.manage",
    z.object({ id, articleNumber: productSchema.shape.articleNumber, name: productSchema.shape.name }),
    { ...input, id: productId },
    (ctx, d) => duplicateProduct(ctx, d.id, d.articleNumber, d.name),
    "duplicate product",
  );
}

export async function setProductStatusAction(slug: string, productId: string, status: "active" | "inactive" | "archived") {
  return run(slug, "products.manage", z.object({ id, status: z.enum(["active", "inactive", "archived"]) }), { id: productId, status }, (ctx, d) => setProductStatus(ctx, d.id, d.status), "product status");
}

export async function deleteProductAction(slug: string, productId: string) {
  return run(slug, "products.manage", id, productId, deleteProduct, "delete product");
}

export async function updateVariantAction(slug: string, variantId: string, input: unknown) {
  return run(slug, "products.manage", z.object({ id, data: variantUpdateSchema }), { id: variantId, data: input }, async (ctx, d) => updateVariant(ctx, d.id, d.data, await actorName(ctx)), "update variant");
}

/** Removes an image uploaded in the form but not saved on a product. */
export async function discardImageAction(slug: string, assetId: string): Promise<InventoryResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, "products.manage");
    if (!auth.ok) return denied(auth);
    if (!id.safeParse(assetId).success) return { ok: false, message: "Invalid image." };
    await discardPendingImage(auth.ctx, assetId);
    return { ok: true };
  } catch (error) {
    console.error("[inventory action] discard image", error);
    return FAILED;
  }
}

// --- Stock -------------------------------------------------------------------------

export async function adjustStockAction(slug: string, input: unknown) {
  return run(slug, "inventory.manage", adjustmentSchema, input, async (ctx, d) => adjustStock(ctx, d, await actorName(ctx)), "adjust stock");
}

export async function scanAdjustAction(slug: string, input: unknown) {
  return run(slug, "inventory.manage", scanAdjustmentSchema, input, async (ctx, d) => adjustScanned(ctx, d, await actorName(ctx)), "scan adjustment");
}

export async function setThresholdsAction(slug: string, input: unknown) {
  return run(slug, "inventory.manage", thresholdSchema, input, setThresholds, "thresholds");
}

export async function transferStockAction(slug: string, input: unknown) {
  return run(slug, "inventory.transfer", transferSchema, input, async (ctx, d) => transferStock(ctx, d, await actorName(ctx)), "transfer");
}

export async function searchVariantsAction(slug: string, q: string, branchId: string): Promise<{ ok: boolean; results: VariantPick[]; message?: string }> {
  try {
    await connectDB();
    const auth = await authorize(slug, "inventory.transfer");
    if (!auth.ok) return { ok: false, results: [], message: auth.message };
    if (!id.safeParse(branchId).success || typeof q !== "string") return { ok: false, results: [] };
    return { ok: true, results: await searchVariantsAtBranch(auth.ctx, q, branchId) };
  } catch (error) {
    console.error("[inventory action] search variants", error);
    return { ok: false, results: [], message: "Search failed. Try again." };
  }
}

// --- CSV import ----------------------------------------------------------------------

export async function previewImportAction(slug: string, form: FormData): Promise<{ ok: false; message: string } | { ok: true; preview: ImportPreview }> {
  try {
    await connectDB();
    const auth = await authorize(slug, "inventory.import");
    if (!auth.ok) return { ok: false, message: auth.message };
    const limit = await rateLimit("inventory-import");
    if (!limit.ok) return { ok: false, message: retryMessage(limit.retryAfterSeconds) };
    const file = await readImportFile(form.get("file"));
    if (!file.ok) return file;
    return { ok: true, preview: await previewImport(auth.ctx, file.text, file.name) };
  } catch (error) {
    console.error("[inventory action] import preview", error);
    return { ok: false, message: "The file could not be checked. Try again." };
  }
}

export async function runImportAction(slug: string, form: FormData): Promise<{ ok: boolean; message: string; errors?: ImportIssue[]; already?: boolean }> {
  try {
    await connectDB();
    const auth = await authorize(slug, "inventory.import");
    if (!auth.ok) return { ok: false, message: auth.message };
    const limit = await rateLimit("inventory-import");
    if (!limit.ok) return { ok: false, message: retryMessage(limit.retryAfterSeconds) };
    const file = await readImportFile(form.get("file"));
    if (!file.ok) return file;
    const result = await runImport(auth.ctx, file.text, file.name, await actorName(auth.ctx));
    if (result.ok) refresh();
    return result.ok ? { ok: true, message: result.message, already: result.already } : { ok: false, message: result.message, errors: result.errors };
  } catch (error) {
    console.error("[inventory action] import", error);
    return { ok: false, message: "The import stopped unexpectedly. Import the same file again to finish it; nothing will be added twice." };
  }
}
