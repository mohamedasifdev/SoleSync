import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { actorName } from "@/lib/purchases/common";
import { authorizeApi } from "@/lib/rbac/api";
import { recordDelivery } from "@/lib/receipts/deliveries";
import { memberDocument } from "@/lib/receipts/documents";
import { PRIVATE_HEADERS, pdfResponse } from "@/lib/receipts/http";
import { loadLogo } from "@/lib/receipts/logo";
import { receiptPdf } from "@/lib/receipts/pdf";
import { isFormat, isLanguage } from "@/lib/receipts/settings";
import { receiptFileName } from "@/lib/receipts/share";

const fail = (status: number, message: string) => NextResponse.json({ message }, { status, headers: PRIVATE_HEADERS });

/** A bill or return as a PDF, for staff who may open it. */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/receipts/[kind]/[id]/pdf">) {
  const { slug, kind, id } = await params;
  const auth = await authorizeApi(slug, "receipts.share");
  if ("response" in auth) return auth.response;
  const { ctx } = auth;
  const limit = await rateLimit("receipt-file");
  if (!limit.ok) return fail(429, retryMessage(limit.retryAfterSeconds));
  const q = request.nextUrl.searchParams;
  try {
    const lang = q.get("lang");
    const actor = { id: ctx.userId, name: await actorName(ctx) };
    const found = await memberDocument(ctx, actor, kind, id, isLanguage(lang) ? lang : undefined);
    if (!found) return fail(404, "This bill was not found.");
    const wanted = q.get("format");
    const format = isFormat(wanted) ? wanted : found.shop.settings.format;
    const pdf = await receiptPdf(found.doc, format, await loadLogo(found.doc.shop.logoUrl));
    await recordDelivery(found.loaded.ref, actor, { method: "pdf", status: "pdf_created", detail: format === "a4" ? "A4" : format });
    return pdfResponse(pdf, receiptFileName(found.doc.shop.name, found.doc.number));
  } catch (error) {
    console.error("[receipts] pdf", error);
    return fail(500, "The PDF could not be made. The bill itself is saved; try again.");
  }
}
