import { NextResponse } from "next/server";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { storeProductImage } from "@/lib/inventory/media";
import { authorizeApi } from "@/lib/rbac/api";

/**
 * Product image upload. A route handler rather than a server action so the
 * browser can report upload progress. The file is checked by its content,
 * stored in this shop's own Cloudinary folder and recorded as the shop's
 * asset; it is attached to a product when the product is saved.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/w/[slug]/products/images">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "products.manage");
  if ("response" in auth) return auth.response;
  const fail = (message: string, status = 400) => NextResponse.json({ ok: false, message }, { status, headers: { "Cache-Control": "no-store" } });

  const limit = await rateLimit("product-image");
  if (!limit.ok) return fail(retryMessage(limit.retryAfterSeconds), 429);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("The upload did not arrive completely. Try again.");
  }
  try {
    const result = await storeProductImage(auth.ctx, form.get("image"));
    if (!result.ok) return fail(result.message);
    return NextResponse.json({ ok: true, image: result.image }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[products] image upload failed", error instanceof Error ? error.message : error);
    return fail("The image could not be saved. Try again.", 500);
  }
}
