import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { labelDocument } from "@/lib/labels/html";
import { openLabelJob } from "@/lib/labels/jobs";
import { authorizeApi } from "@/lib/rbac/api";
import { PRIVATE_HEADERS } from "@/lib/receipts/http";

const page = (status: number, message: string) =>
  new Response(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Labels</title><p style="font:16px system-ui;padding:24px">${message}</p>`, { status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" } });

/** The labels of one job and nothing else, for the browser's print window. `view=page` is for a tab of its own; `auto=1` opens the print window once loaded. */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/labels/[id]/print">) {
  const { slug, id } = await params;
  const auth = await authorizeApi(slug, "labels.print");
  if ("response" in auth) return page(auth.response.status, "You cannot open these labels. Log in to SoleSync and try again.");
  try {
    const job = await openLabelJob(auth.ctx, id, "print");
    if (!job) return page(404, "These labels were not found.");
    const nonce = randomBytes(16).toString("base64");
    const q = request.nextUrl.searchParams;
    const own = q.get("view") === "page";
    return new Response(labelDocument(job, { nonce, page: own, auto: own && q.get("auto") === "1" }), {
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; img-src https://res.cloudinary.com; style-src 'unsafe-inline'; font-src 'self'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
      },
    });
  } catch (error) {
    console.error("[labels] print view", error);
    return page(500, "The labels could not be shown. Try again.");
  }
}
