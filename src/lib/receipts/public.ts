import "server-only";
import { connectDB } from "@/lib/db";
import { rateLimit } from "@/lib/auth/rate-limit";
import { describe, loadForLink, receiptShop, type LoadedReceipt, type ReceiptShop } from "./documents";
import { findLink } from "./links";
import type { ReceiptDoc } from "./model";

export type PublicReceipt = { ok: true; doc: ReceiptDoc; shop: ReceiptShop; loaded: LoadedReceipt; expiresAt: Date } | { ok: false; reason: "invalid" | "expired" | "revoked" | "busy" };

/** Opens a customer's link. The limit is counted before the token is looked at, so guessing is slowed down too. */
export async function openPublicReceipt(token: string, action: "receipt-view" | "receipt-download"): Promise<PublicReceipt> {
  await connectDB();
  if (!(await rateLimit(action)).ok) return { ok: false, reason: "busy" };
  const found = await findLink(token);
  if (!found.ok) return found;
  const [loaded, shop] = await Promise.all([loadForLink(found.link), receiptShop(found.link.shopId)]);
  if (!loaded || !shop.active) return { ok: false, reason: "invalid" };
  return { ok: true, doc: describe(loaded, shop, { audience: "public" }), shop, loaded, expiresAt: found.link.expiresAt };
}
