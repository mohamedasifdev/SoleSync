import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { actorName } from "@/lib/purchases/common";
import { authorizeApi } from "@/lib/rbac/api";
import { memberDocument } from "@/lib/receipts/documents";
import { renderReceipt } from "@/lib/receipts/html";
import { PRIVATE_HEADERS } from "@/lib/receipts/http";
import { RECEIPT_FORMATS, isFormat, isLanguage } from "@/lib/receipts/settings";

const page = (status: number, message: string) =>
  new Response(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bill</title><p style="font:16px system-ui;padding:24px">${message}</p>`, { status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" } });

/**
 * One bill or return as a page that holds nothing else, ready for the
 * browser's print window. `view=page` adds a print button for opening it in
 * its own tab, and `auto=1` opens the print window once it has loaded.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/receipts/[kind]/[id]/print">) {
  const { slug, kind, id } = await params;
  const auth = await authorizeApi(slug, "receipts.share");
  if ("response" in auth) return page(auth.response.status, "You cannot open this bill. Log in to SoleSync and try again.");
  const { ctx } = auth;
  const q = request.nextUrl.searchParams;
  try {
    const wanted = q.get("lang");
    const lang = isLanguage(wanted) ? wanted : undefined;
    const found = await memberDocument(ctx, { id: ctx.userId, name: await actorName(ctx) }, kind, id, lang);
    if (!found) return page(404, "This bill was not found.");
    const asked = q.get("format");
    const format = isFormat(asked) ? asked : found.shop.settings.format;
    const nonce = randomBytes(16).toString("base64");
    const standalone = q.get("view") === "page";
    const html = renderReceipt(found.doc, format, {
      nonce,
      auto: standalone && q.get("auto") === "1",
      bar: standalone ? { print: "Print", formats: RECEIPT_FORMATS.map((f) => ({ label: f.label, href: `?${new URLSearchParams({ view: "page", format: f.value, ...(lang ? { lang } : {}) })}`, current: f.value === format })) } : undefined,
    });
    return new Response(html, {
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; img-src https://res.cloudinary.com; style-src 'unsafe-inline'; font-src 'self'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
      },
    });
  } catch (error) {
    console.error("[receipts] print view", error);
    return page(500, "The bill could not be shown. It is saved; try again.");
  }
}
