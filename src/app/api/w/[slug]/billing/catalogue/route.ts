import type { NextRequest } from "next/server";
import { authorizeApi, json } from "@/lib/rbac/api";
import { counterCatalogue, counterItems } from "@/lib/sales/queries";

/**
 * Products for the billing counter at one of the member's branches: a search,
 * or with `ids` the current details of a saved cart. Selling prices and stock only.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/billing/catalogue">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "billing.operate");
  if ("response" in auth) return auth.response;
  const q = request.nextUrl.searchParams;
  const branchId = q.get("branch") ?? "";
  const ids = q.get("ids");
  if (ids !== null) return json({ products: await counterItems(auth.ctx, branchId, ids.split(",")), exact: null, more: false });
  return json(await counterCatalogue(auth.ctx, { branchId, q: q.get("q") ?? "", brand: q.get("brand") ?? "", category: q.get("category") ?? "" }));
}
