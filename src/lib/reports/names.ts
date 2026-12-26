import "server-only";
import type { Types } from "mongoose";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";

/** Names of the shop's categories and brands by id. */
export async function namesOf(ctx: WorkspaceContext, what: "category" | "brand") {
  const rows = what === "category" ? await Category.find({ shopId: ctx.shop.id }).select("name").lean() : await Brand.find({ shopId: ctx.shop.id }).select("name").lean();
  const map = new Map(rows.map((r) => [String(r._id), r.name]));
  return (id: string | null | undefined) => (id ? (map.get(id) ?? (what === "category" ? "Removed category" : "Removed brand")) : what === "category" ? "No category" : "No brand");
}

export type ProductInfo = { id: string; name: string; article: string; brandId: string; categoryId: string; image: string | null; sizeSystem: string; status: string; mrp: number; createdAt: Date };

export async function productsById(ctx: WorkspaceContext, ids?: Types.ObjectId[] | null) {
  const rows = await Product.find({ shopId: ctx.shop.id, ...(ids ? { _id: { $in: ids } } : {}) })
    .select("name articleNumber brandId categoryId images sizeSystem status mrp createdAt")
    .lean();
  return new Map<string, ProductInfo>(
    rows.map((p) => [String(p._id), { id: String(p._id), name: p.name, article: p.articleNumber, brandId: p.brandId ? String(p.brandId) : "", categoryId: p.categoryId ? String(p.categoryId) : "", image: p.images?.[0]?.url ?? null, sizeSystem: p.sizeSystem, status: p.status, mrp: p.mrp, createdAt: p.createdAt }]),
  );
}
