import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/rate-limit";
import { objectIdString } from "@/lib/inventory/validation";
import { authorizeApi, json } from "@/lib/rbac/api";
import { searchByPicture } from "@/lib/visual";

/**
 * Products that look like a picture. Only the numbers the browser worked out
 * arrive here, never the photo, and nothing of the search is kept.
 */

const paise = z.number().int().min(0).max(1e10);
const body = z
  .strictObject({
    vector: z.string().max(1100).optional(),
    product: objectIdString.optional(),
    category: objectIdString.optional(),
    brand: objectIdString.optional(),
    branch: objectIdString.optional(),
    size: z.string().trim().min(1).max(20).optional(),
    sizeSystem: z.string().max(12).optional(),
    colour: z.string().trim().min(1).max(40).optional(),
    minPaise: paise.optional(),
    maxPaise: paise.optional(),
    onlyInStock: z.boolean().optional(),
  })
  .refine((b) => Boolean(b.vector) !== Boolean(b.product));

const refuse = (status: number, message: string, code = "failed") => NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/visual/search">) {
  const { slug } = await params;
  // A page on another site cannot send JSON here with the member's cookie.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return refuse(415, "Send JSON.");
  if (Number(request.headers.get("content-length") ?? 0) > 4000) return refuse(413, "This is too much for one search.");
  const auth = await authorizeApi(slug, "visual.search");
  if ("response" in auth) return auth.response;
  if (!(await rateLimit("visual", auth.ctx.userId)).ok) return refuse(429, "Many searches in a short time. Wait a few minutes and try again.");
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "This search could not be read. Check the filters and try again.");
  try {
    const r = await searchByPicture(auth.ctx, parsed.data);
    return r.ok ? json(r) : refuse(r.code === "product" ? 404 : 422, r.message, r.code);
  } catch (error) {
    console.error("[visual] search", error);
    return refuse(500, "The search did not work. Try again.");
  }
}
