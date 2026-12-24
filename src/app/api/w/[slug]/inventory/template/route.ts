import { NextResponse } from "next/server";
import { toCsv } from "@/lib/inventory/csv";
import { importTemplate } from "@/lib/inventory/importer";
import { authorizeApi } from "@/lib/rbac/api";

/** The CSV import template: the columns, and two example rows to replace. */
export async function GET(_request: Request, { params }: RouteContext<"/api/w/[slug]/inventory/template">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "inventory.import");
  if ("response" in auth) return auth.response;
  const { header, rows } = importTemplate();
  return new NextResponse(toCsv(header, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="solesync-product-import-template.csv"',
      "Cache-Control": "no-store",
    },
  });
}
