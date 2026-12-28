import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/rate-limit";
import { pictureForSearch } from "@/lib/inventory/images";
import { objectIdString } from "@/lib/inventory/validation";
import { authorizeApi, json } from "@/lib/rbac/api";
import { retryPictures, savePicture, visualIndex } from "@/lib/visual";

/**
 * Preparing the shop's product pictures for picture search: which come next,
 * and keeping the numbers worked out for them. For the owner, whose browser
 * does the work, and only after they agreed to it.
 */

const MAX_BATCH = 16;
const refuse = (status: number, message: string) => NextResponse.json({ message }, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/visual/pictures">) {
  const auth = await authorizeApi((await params).slug, "intelligence.manage");
  if ("response" in auth) return auth.response;
  const product = request.nextUrl.searchParams.get("product") ?? undefined;
  if (product && !objectIdString.safeParse(product).success) return refuse(400, "This product was not found.");
  try {
    const index = await visualIndex(auth.ctx, MAX_BATCH, product);
    // Only pictures from our own store are ever fetched by the browser.
    return json({ ...index, next: index.on ? index.next.map((p) => ({ ...p, url: pictureForSearch(p.url) ?? "" })) : [] });
  } catch (error) {
    console.error("[visual] pictures", error);
    return refuse(500, "The pictures could not be listed. Try again.");
  }
}

const body = z.union([
  z.strictObject({ retry: z.literal(true) }),
  z.strictObject({
    rows: z
      .array(z.strictObject({ productId: objectIdString, assetId: objectIdString, vector: z.string().max(1100).optional(), reason: z.enum(["network", "picture", "small", "device"]).optional() }).refine((r) => Boolean(r.vector) !== Boolean(r.reason)))
      .min(1)
      .max(MAX_BATCH),
  }),
]);
export async function POST(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/visual/pictures">) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return refuse(415, "Send JSON.");
  if (Number(request.headers.get("content-length") ?? 0) > 40_000) return refuse(413, "This is too much at once.");
  const auth = await authorizeApi((await params).slug, "intelligence.manage");
  if ("response" in auth) return auth.response;
  if (!(await rateLimit("visual", auth.ctx.userId)).ok) return refuse(429, "Many pictures in a short time. The rest can go on in a few minutes.");
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "These pictures could not be read.");
  try {
    if ("retry" in parsed.data) {
      await retryPictures(auth.ctx);
      return json({ ok: true });
    }
    const r = await savePicture(auth.ctx, parsed.data.rows);
    return r ? json({ ok: true, ...r }) : refuse(409, "Picture search is off for this shop.");
  } catch (error) {
    console.error("[visual] save", error);
    return refuse(500, "The pictures could not be saved. Try again.");
  }
}
