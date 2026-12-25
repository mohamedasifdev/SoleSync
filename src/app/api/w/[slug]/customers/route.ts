import type { NextRequest } from "next/server";
import { authorizeApi, json } from "@/lib/rbac/api";
import { searchCustomers } from "@/lib/sales/queries";

/** Up to eight of this shop's customers by name or mobile number, for the billing counter. */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/customers">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "customers.manage");
  if ("response" in auth) return auth.response;
  return json({ customers: await searchCustomers(auth.ctx, request.nextUrl.searchParams.get("q") ?? "") });
}
