import { NextResponse, type NextRequest } from "next/server";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { authorizeApi, json } from "@/lib/rbac/api";
import { scanEventSchema, WORKFLOWS } from "@/lib/scanning/contract";
import { resolveScan } from "@/lib/scanning/resolve";

const refuse = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Looks up one scan for a signed-in member. The shop is the one in the
 * address, checked against their membership; the branch must be one of
 * theirs; the workflow decides the permission. Read only, so sending the
 * same event twice is harmless.
 */
export async function POST(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/scan">) {
  const { slug } = await params;
  // A page on another site cannot send JSON here with the member's cookie.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return refuse(415, "unsupported", "Send the scan as JSON.");
  if (Number(request.headers.get("content-length") ?? 0) > 4096) return refuse(413, "too_large", "This scan is too large.");
  const parsed = scanEventSchema.safeParse(await request.json().catch(() => null));
  // Authorized before anything about the body is reported.
  const auth = await authorizeApi(slug, parsed.success ? WORKFLOWS[parsed.data.workflow].permission : "workspace.view");
  if ("response" in auth) return auth.response;
  if (!parsed.success) return refuse(400, "invalid", "This scan could not be read. Scan it again.");
  const event = parsed.data;
  if (event.source === "solescan") return refuse(403, "device_not_paired", "SoleScan devices cannot be connected yet.");
  const { ctx } = auth;
  const branch = ctx.branches.find((b) => b.id === event.branchId.toLowerCase() && b.status === "active");
  if (!branch) return refuse(403, "forbidden", "You cannot work at that branch.");
  try {
    const limit = await rateLimit("scan", ctx.userId);
    if (!limit.ok) return refuse(429, "limited", retryMessage(limit.retryAfterSeconds));
    return json(await resolveScan(ctx, { ...event, branchId: branch.id }));
  } catch (error) {
    console.error("[scan]", (error as Error).message);
    return refuse(500, "failed", "The code could not be looked up. Try again.");
  }
}
