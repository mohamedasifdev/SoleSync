import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { shopTimeZone } from "@/lib/dashboard/data";
import { exportInventory, exportMovements, exportProducts } from "@/lib/inventory/exporter";
import { authorizeApi } from "@/lib/rbac/api";

/**
 * CSV downloads: products (one row per size and colour), current inventory
 * per branch, and stock movement history. Scoped to the caller's shop and
 * branches; purchase prices and stock value only for inventory.costs.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/inventory/export">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "inventory.export");
  if ("response" in auth) return auth.response;
  const { ctx } = auth;
  const q = request.nextUrl.searchParams;
  const type = q.get("type");
  const get = (k: string) => q.get(k) ?? undefined;

  let csv: string;
  try {
    if (type === "products") csv = await exportProducts(ctx);
    else if (type === "inventory") csv = await exportInventory(ctx, q.get("branch"));
    else if (type === "movements") {
      csv = await exportMovements(ctx, { branch: get("branch"), product: get("product"), type: get("movement"), user: get("user"), from: get("from"), to: get("to") }, await shopTimeZone(ctx));
    } else return NextResponse.json({ error: "bad_request", message: "Unknown export." }, { status: 400 });
  } catch (error) {
    console.error("[export] failed", error);
    return NextResponse.json({ error: "failed", message: "The export could not be created. Try again." }, { status: 500 });
  }

  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ctx.shop.slug}-${type}-${date}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
