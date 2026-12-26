import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { describeCloudinaryError } from "@/lib/cloudinary";
import { mayViewExpenses } from "@/lib/expenses/expenses";
import { readReceipt } from "@/lib/expenses/receipts";
import { authorizeApi } from "@/lib/rbac/api";
import { PRIVATE_HEADERS } from "@/lib/receipts/http";

const refuse = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: PRIVATE_HEADERS });

/** A receipt of an expense, read from private storage for a member who may see that expense. */
export async function GET(_: NextRequest, { params }: RouteContext<"/api/w/[slug]/expenses/[id]/receipts/[receiptId]">) {
  const { slug, id, receiptId } = await params;
  const auth = await authorizeApi(slug, "workspace.view");
  if ("response" in auth) return auth.response;
  if (!mayViewExpenses(auth.ctx)) return refuse(403, "forbidden", "You do not have permission to open this receipt.");
  try {
    const file = await readReceipt(auth.ctx, id, receiptId);
    if (!file) return refuse(404, "not_found", "This receipt was not found.");
    return new Response(new Uint8Array(file.bytes), { headers: { ...PRIVATE_HEADERS, "Content-Type": file.type, "Content-Disposition": `inline; filename="${file.name.replace(/[^\w.() -]/g, "") || "receipt"}"`, "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
  } catch (error) {
    console.error(`[expenses] receipt read failed: ${describeCloudinaryError(error).log}`);
    return refuse(502, "unavailable", "The receipt could not be opened. Try again.");
  }
}
