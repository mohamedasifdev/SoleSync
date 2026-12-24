import "server-only";
import { Types } from "mongoose";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import type { Outcome } from "@/lib/rbac/team";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { DEFAULT_CATEGORIES, normalizeKey } from "./constants";

/**
 * Categories, subcategories and brands. Each shop has its own; every query
 * is pinned to the caller's shop. Anything a product uses is archived, never
 * deleted.
 */

export type CategoryRow = { id: string; name: string; status: "active" | "archived"; productCount: number; subcategories: { id: string; name: string; status: "active" | "archived"; productCount: number }[] };
export type BrandRow = { id: string; name: string; status: "active" | "archived"; productCount: number };

const oid = (id: string) => new Types.ObjectId(id);
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

export async function listCatalog(ctx: WorkspaceContext): Promise<{ categories: CategoryRow[]; brands: BrandRow[] }> {
  const [cats, brands, catCounts, subCounts, brandCounts] = await Promise.all([
    Category.find({ shopId: ctx.shop.id }).sort({ sortOrder: 1, name: 1 }).lean(),
    Brand.find({ shopId: ctx.shop.id }).sort({ name: 1 }).lean(),
    Product.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId: ctx.shop.id, categoryId: { $ne: null } } }, { $group: { _id: "$categoryId", n: { $sum: 1 } } }]),
    Product.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId: ctx.shop.id, subcategoryId: { $ne: null } } }, { $group: { _id: "$subcategoryId", n: { $sum: 1 } } }]),
    Product.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId: ctx.shop.id, brandId: { $ne: null } } }, { $group: { _id: "$brandId", n: { $sum: 1 } } }]),
  ]);
  const count = new Map([...catCounts, ...subCounts].map((c) => [String(c._id), c.n]));
  const bCount = new Map(brandCounts.map((c) => [String(c._id), c.n]));
  const status = (s: string | null | undefined) => (s === "archived" ? "archived" : "active") as "active" | "archived";
  const top = cats.filter((c) => !c.parentId);
  return {
    categories: top.map((c) => ({
      id: String(c._id),
      name: c.name,
      status: status(c.status),
      productCount: count.get(String(c._id)) ?? 0,
      subcategories: cats
        .filter((s) => s.parentId && String(s.parentId) === String(c._id))
        .map((s) => ({ id: String(s._id), name: s.name, status: status(s.status), productCount: count.get(String(s._id)) ?? 0 })),
    })),
    brands: brands.map((b) => ({ id: String(b._id), name: b.name, status: status(b.status), productCount: bCount.get(String(b._id)) ?? 0 })),
  };
}

/** Active categories and brands for product forms and filters. */
export async function catalogOptions(ctx: WorkspaceContext) {
  const [cats, brands] = await Promise.all([
    Category.find({ shopId: ctx.shop.id }).select("name parentId status").sort({ sortOrder: 1, name: 1 }).lean(),
    Brand.find({ shopId: ctx.shop.id }).select("name status").sort({ name: 1 }).lean(),
  ]);
  return {
    categories: cats
      .filter((c) => !c.parentId)
      .map((c) => ({
        id: String(c._id),
        name: c.name,
        archived: c.status === "archived",
        subcategories: cats.filter((s) => s.parentId && String(s.parentId) === String(c._id)).map((s) => ({ id: String(s._id), name: s.name, archived: s.status === "archived" })),
      })),
    brands: brands.map((b) => ({ id: String(b._id), name: b.name, archived: b.status === "archived" })),
  };
}

export type CatalogOptions = Awaited<ReturnType<typeof catalogOptions>>;

// --- Categories ----------------------------------------------------------------

export async function createCategory(ctx: WorkspaceContext, name: string, parentId: string | null): Promise<Outcome> {
  if (parentId) {
    const parent = await Category.findOne({ _id: oid(parentId), shopId: ctx.shop.id, parentId: null }).lean();
    if (!parent) return { ok: false, message: "That category was not found." };
  }
  try {
    await Category.create({ shopId: ctx.shop.id, parentId: parentId ? oid(parentId) : null, name, key: normalizeKey(name) });
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, field: "name", message: parentId ? "This subcategory already exists." : "This category already exists." };
    throw error;
  }
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: name, targetLabel: name, details: { kind: parentId ? "subcategory" : "category", change: "added" } });
  return { ok: true, message: `${name} added.` };
}

export async function renameCategory(ctx: WorkspaceContext, id: string, name: string): Promise<Outcome> {
  const cat = await Category.findOne({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!cat) return { ok: false, message: "That category was not found." };
  try {
    await Category.updateOne({ _id: cat._id, shopId: ctx.shop.id }, { name, key: normalizeKey(name) });
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, field: "name", message: "Another category already has this name." };
    throw error;
  }
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: id, targetLabel: name, details: { kind: cat.parentId ? "subcategory" : "category", change: `renamed ${cat.name} to` } });
  return { ok: true, message: "Renamed." };
}

export async function setCategoryStatus(ctx: WorkspaceContext, id: string, archived: boolean): Promise<Outcome> {
  const cat = await Category.findOne({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!cat) return { ok: false, message: "That category was not found." };
  await Category.updateOne({ _id: cat._id, shopId: ctx.shop.id }, { status: archived ? "archived" : "active" });
  // Archiving a category archives its subcategories with it.
  if (!cat.parentId && archived) await Category.updateMany({ shopId: ctx.shop.id, parentId: cat._id }, { status: "archived" });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: id, targetLabel: cat.name, details: { kind: cat.parentId ? "subcategory" : "category", change: archived ? "archived" : "restored" } });
  return { ok: true, message: archived ? `${cat.name} archived. Products keep it; it is no longer offered for new products.` : `${cat.name} restored.` };
}

export async function deleteCategory(ctx: WorkspaceContext, id: string): Promise<Outcome> {
  const cat = await Category.findOne({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!cat) return { ok: false, message: "That category was not found." };
  const used = await Product.exists({ shopId: ctx.shop.id, $or: [{ categoryId: cat._id }, { subcategoryId: cat._id }] });
  if (used) return { ok: false, message: `${cat.name} is used by products. Archive it instead.` };
  if (!cat.parentId && (await Category.exists({ shopId: ctx.shop.id, parentId: cat._id }))) return { ok: false, message: `Remove the subcategories of ${cat.name} first.` };
  await Category.deleteOne({ _id: cat._id, shopId: ctx.shop.id });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: id, targetLabel: cat.name, details: { kind: cat.parentId ? "subcategory" : "category", change: "deleted" } });
  return { ok: true, message: `${cat.name} deleted.` };
}

/** Adds any of the standard footwear categories the shop does not have yet. */
export async function addDefaultCategories(ctx: WorkspaceContext): Promise<Outcome> {
  const existing = new Set((await Category.find({ shopId: ctx.shop.id, parentId: null }).select("key").lean()).map((c) => c.key));
  const missing = DEFAULT_CATEGORIES.filter((name) => !existing.has(normalizeKey(name)));
  if (missing.length === 0) return { ok: true, message: "All the standard footwear categories are already there." };
  const docs = missing.map((name) => ({ shopId: ctx.shop.id, parentId: null, name, key: normalizeKey(name), sortOrder: DEFAULT_CATEGORIES.indexOf(name) }));
  try {
    await Category.insertMany(docs, { ordered: false });
  } catch (error) {
    if (!isDuplicate(error) && !(error as { writeErrors?: unknown[] }).writeErrors) throw error;
  }
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: "defaults", targetLabel: `${missing.length} standard categories`, details: { kind: "", change: "added" } });
  return { ok: true, message: `${missing.length} footwear ${missing.length === 1 ? "category" : "categories"} added.` };
}

// --- Brands --------------------------------------------------------------------

export async function createBrand(ctx: WorkspaceContext, name: string): Promise<Outcome & { id?: string }> {
  try {
    const brand = await Brand.create({ shopId: ctx.shop.id, name, key: normalizeKey(name) });
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: String(brand._id), targetLabel: name, details: { kind: "brand", change: "added" } });
    return { ok: true, message: `${name} added.`, id: String(brand._id) };
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, field: "name", message: "This brand already exists." };
    throw error;
  }
}

export async function renameBrand(ctx: WorkspaceContext, id: string, name: string): Promise<Outcome> {
  const brand = await Brand.findOne({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!brand) return { ok: false, message: "That brand was not found." };
  try {
    await Brand.updateOne({ _id: brand._id, shopId: ctx.shop.id }, { name, key: normalizeKey(name) });
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, field: "name", message: "Another brand already has this name." };
    throw error;
  }
  await refreshSearchText(ctx.shop.id, { brandId: brand._id });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: id, targetLabel: name, details: { kind: "brand", change: `renamed ${brand.name} to` } });
  return { ok: true, message: "Renamed." };
}

export async function setBrandStatus(ctx: WorkspaceContext, id: string, archived: boolean): Promise<Outcome> {
  const brand = await Brand.findOne({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!brand) return { ok: false, message: "That brand was not found." };
  await Brand.updateOne({ _id: brand._id, shopId: ctx.shop.id }, { status: archived ? "archived" : "active" });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: id, targetLabel: brand.name, details: { kind: "brand", change: archived ? "archived" : "restored" } });
  return { ok: true, message: archived ? `${brand.name} archived.` : `${brand.name} restored.` };
}

export async function deleteBrand(ctx: WorkspaceContext, id: string): Promise<Outcome> {
  const brand = await Brand.findOne({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!brand) return { ok: false, message: "That brand was not found." };
  if (await Product.exists({ shopId: ctx.shop.id, brandId: brand._id })) return { ok: false, message: `${brand.name} is used by products. Archive it instead.` };
  await Brand.deleteOne({ _id: brand._id, shopId: ctx.shop.id });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "catalog.changed", targetType: "catalog", targetId: id, targetLabel: brand.name, details: { kind: "brand", change: "deleted" } });
  return { ok: true, message: `${brand.name} deleted.` };
}

/** Rebuilds the search text of products after a brand rename. */
export async function refreshSearchText(shopId: Types.ObjectId, filter: { brandId?: Types.ObjectId; productId?: Types.ObjectId }) {
  const products = await Product.find({ shopId, ...filter }).select("name articleNumber material brandId").lean();
  if (products.length === 0) return;
  const brandIds = [...new Set(products.map((p) => p.brandId).filter(Boolean).map(String))];
  const brands = await Brand.find({ _id: { $in: brandIds.map(oid) }, shopId }).select("name").lean();
  const brandName = new Map(brands.map((b) => [String(b._id), b.name]));
  await Product.bulkWrite(
    products.map((p) => ({
      updateOne: { filter: { _id: p._id, shopId }, update: { $set: { searchText: searchTextOf(p.name, p.articleNumber, p.brandId ? brandName.get(String(p.brandId)) : "", p.material ?? "") } } },
    })),
  );
}

export const searchTextOf = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" ").toLowerCase();
