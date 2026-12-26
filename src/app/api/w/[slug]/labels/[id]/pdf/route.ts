import { NextResponse, type NextRequest } from "next/server";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { openLabelJob } from "@/lib/labels/jobs";
import { labelsPdf } from "@/lib/labels/pdf";
import { authorizeApi } from "@/lib/rbac/api";
import { pdfResponse } from "@/lib/receipts/http";
import { loadLogo } from "@/lib/receipts/logo";

const refuse = (status: number, message: string) => NextResponse.json({ message }, { status, headers: { "Cache-Control": "no-store" } });

/** A label job as a PDF at exact size. */
export async function GET(_request: NextRequest, { params }: RouteContext<"/api/w/[slug]/labels/[id]/pdf">) {
  const { slug, id } = await params;
  const auth = await authorizeApi(slug, "labels.print");
  if ("response" in auth) return auth.response;
  const limit = await rateLimit("label-file");
  if (!limit.ok) return refuse(429, retryMessage(limit.retryAfterSeconds));
  try {
    const job = await openLabelJob(auth.ctx, id, "pdf");
    if (!job) return refuse(404, "These labels were not found.");
    const count = job.lines.reduce((n, l) => n + l.copies, 0);
    return pdfResponse(await labelsPdf(job, await loadLogo(job.logoUrl)), `SoleSync-labels-${count}-${id.slice(-6)}.pdf`);
  } catch (error) {
    console.error("[labels] pdf", error);
    return refuse(500, "The PDF could not be made. Try again.");
  }
}
