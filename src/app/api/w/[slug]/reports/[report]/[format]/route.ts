import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/rbac/api";
import { PRIVATE_HEADERS, pdfResponse } from "@/lib/receipts/http";
import { documentLogoUrl, loadLogo } from "@/lib/receipts/logo";
import { buildReport } from "@/lib/reports/build";
import { reportCsv } from "@/lib/reports/csv";
import { reportDocument } from "@/lib/reports/html";
import { reportPdf } from "@/lib/reports/pdf";
import { reportXlsx } from "@/lib/reports/xlsx";

const TYPES = { csv: "text/csv; charset=utf-8", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } as const;
const refuse = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: PRIVATE_HEADERS });
const page = (status: number, message: string) =>
  new Response(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Report</title><p style="font:16px system-ui;padding:24px">${message}</p>`, { status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" } });

/** A report as a file or a printable page. The report is built again here, with the same checks as on the screen. */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/reports/[report]/[format]">) {
  const { slug, report: key, format } = await params;
  const print = format === "print";
  if (!["csv", "xlsx", "pdf", "print"].includes(format)) return refuse(404, "not_found", "Unknown file type.");
  const auth = await authorizeApi(slug, "workspace.view");
  if ("response" in auth) return print ? page(auth.response.status, "You cannot open this report. Log in to SoleSync and try again.") : auth.response;
  const q = request.nextUrl.searchParams;
  try {
    const built = await buildReport(auth.ctx, key, Object.fromEntries(q), "export");
    if (!built) return print ? page(403, "You do not have permission to open this report.") : refuse(403, "forbidden", "You do not have permission to open this report.");
    const { report, head, scope } = built;
    const logoUrl = documentLogoUrl(head.logoUrl);
    const name = `${report.key}-${scope.view ? `${scope.view}-` : ""}${built.def.filters.includes("period") ? `${scope.period.from}-to-${scope.period.to}` : scope.today}`;
    if (format === "pdf") return pdfResponse(await reportPdf(report, head, await loadLogo(logoUrl)), `${name}.pdf`);
    if (print) {
      const nonce = randomBytes(16).toString("base64");
      const own = q.get("own") === "1";
      return new Response(reportDocument(report, head, logoUrl, { nonce, page: own, auto: own && q.get("auto") === "1" }), {
        headers: {
          ...PRIVATE_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": `default-src 'none'; img-src https://res.cloudinary.com; style-src 'unsafe-inline'; font-src 'self'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
        },
      });
    }
    const kind = format as "csv" | "xlsx";
    const body = kind === "csv" ? reportCsv(report, head) : new Uint8Array(reportXlsx(report, head));
    return new Response(body, { headers: { ...PRIVATE_HEADERS, "Content-Type": TYPES[kind], "Content-Disposition": `attachment; filename="${name}.${kind}"` } });
  } catch (error) {
    console.error(`[reports] ${key} ${format}`, error);
    return print ? page(500, "The report could not be made. Try again.") : refuse(500, "failed", "The report could not be made. Try again, or choose a shorter period.");
  }
}
