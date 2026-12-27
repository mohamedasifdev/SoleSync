import "server-only";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Customer } from "@/models/Customer";
import { Product } from "@/models/Product";
import { Supplier } from "@/models/Supplier";

/**
 * Names of this shop's customers that stand in a text, so they can be taken
 * out before it goes to the AI service. A name that is also a product's,
 * brand's, category's, supplier's or branch's stays, because a lookup may need it.
 */
export async function customerNamesIn(ctx: WorkspaceContext, text: string): Promise<string[]> {
  const words = text.toLowerCase().replace(/\s+/g, " ");
  if (words.length < 3) return [];
  const found = await Customer.find({ shopId: ctx.shop.id, $expr: { $and: [{ $gte: [{ $strLenCP: "$name" }, 3] }, { $gte: [{ $indexOfCP: [words, { $toLower: "$name" }] }, 0] }] } }).select("name").limit(50).lean();
  const kept = await Promise.all(
    found.map(async ({ name }) => {
      const same = { shopId: ctx.shop.id, name: new RegExp(`(^|[^\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}]|$)`, "iu") };
      const other = ctx.branches.some((b) => b.name.toLowerCase() === name.toLowerCase()) || (await Promise.all([Product.exists(same), Brand.exists(same), Category.exists(same), Supplier.exists(same)])).some(Boolean);
      return other ? null : name;
    }),
  );
  return kept.filter((n) => n !== null);
}
