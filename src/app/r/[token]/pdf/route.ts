import type { NextRequest } from "next/server";
import { PRIVATE_HEADERS, pdfResponse } from "@/lib/receipts/http";
import { loadLogo } from "@/lib/receipts/logo";
import { receiptPdf } from "@/lib/receipts/pdf";
import { openPublicReceipt } from "@/lib/receipts/public";
import { receiptFileName } from "@/lib/receipts/share";

const STATUS = { invalid: 404, expired: 410, revoked: 410, busy: 429 } as const;
const TEXT = { invalid: "This link does not open a bill.", expired: "This link has expired. Ask the shop for a new one.", revoked: "This link was turned off by the shop.", busy: "Too many requests. Try again in a few minutes." };

/** The customer's copy. Always A4: it is read on a screen or an ordinary printer. */
export async function GET(_: NextRequest, { params }: RouteContext<"/r/[token]/pdf">) {
  const { token } = await params;
  const headers = { ...PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" };
  try {
    const r = await openPublicReceipt(token, "receipt-download");
    if (!r.ok) return new Response(TEXT[r.reason], { status: STATUS[r.reason], headers });
    return pdfResponse(await receiptPdf(r.doc, "a4", await loadLogo(r.doc.shop.logoUrl)), receiptFileName(r.doc.shop.name, r.doc.number));
  } catch (error) {
    console.error("[receipts] public pdf", (error as Error).name);
    return new Response("The PDF could not be made. Try again.", { status: 500, headers });
  }
}
