"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { emailConfigured } from "@/lib/email";
import { actorName } from "@/lib/purchases/common";
import { audit } from "@/lib/rbac/audit";
import { authorize, can, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { recordDelivery } from "@/lib/receipts/deliveries";
import { linkFor, loadForMember, receiptShop, type LoadedReceipt } from "@/lib/receipts/documents";
import { emailReceipt } from "@/lib/receipts/email";
import { receiptLink, revokeLink, type Actor, type LinkState } from "@/lib/receipts/links";
import { amount } from "@/lib/receipts/model";
import { qrImage } from "@/lib/receipts/qr";
import type { ReceiptSettings } from "@/lib/receipts/settings";
import { maskMobile, receiptFileName, receiptMessage, whatsappNumber } from "@/lib/receipts/share";
import { receiptEmailSchema, receiptEventSchema, receiptRef, receiptSettingsSchema } from "@/lib/receipts/validation";
import { Shop } from "@/models/Shop";

/**
 * Printing and sharing. Each action authorizes from the session and workspace
 * slug, then opens the bill under the same rules as the bill's own page. None
 * of them can change a bill, its stock or its money.
 */

export type ReceiptResult = { ok: boolean; message?: string; fieldErrors?: Record<string, string | undefined> };
type Denied = { ok: false; message: string; fieldErrors?: Record<string, string> };

async function open<S extends z.ZodType>(slug: unknown, permission: Permission, schema: S, input: unknown): Promise<{ ok: true; ctx: WorkspaceContext; data: z.output<S>; actor: Actor } | Denied> {
  await connectDB();
  const auth = await authorize(slug, permission);
  if (!auth.ok) return { ok: false, message: auth.message };
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the highlighted fields.", fieldErrors };
  }
  return { ok: true, ctx: auth.ctx, data: parsed.data, actor: { id: auth.ctx.userId, name: await actorName(auth.ctx) } };
}
const NOT_FOUND: Denied = { ok: false, message: "This bill was not found, or you do not have access to it." };
const failed = (label: string, error: unknown): Denied => {
  console.error(`[receipts action] ${label}`, error);
  return { ok: false, message: "Something went wrong. The bill itself is saved; try again." };
};

export type LinkView = { status: "active"; url: string; expiresAt: string; qr: { size: number; path: string } } | { status: "revoked" | "unavailable" };
const linkView = (l: LinkState): LinkView => (l.status === "active" ? { status: "active", url: l.url, expiresAt: l.expiresAt.toISOString(), qr: qrImage(l.url) } : { status: l.status });
const messageFor = (loaded: LoadedReceipt, shopName: string, link: LinkView) => receiptMessage({ shopName, number: loaded.number, total: amount(loaded.totalPaise), kind: loaded.ref.kind, url: link.status === "active" ? link.url : null });

export type ReceiptOptions = {
  ok: true;
  number: string;
  shopName: string;
  fileName: string;
  timeZone: string;
  format: ReceiptSettings["format"];
  language: ReceiptSettings["language"];
  action: ReceiptSettings["action"];
  mobile: string;
  email: string;
  emailReady: boolean;
  message: string;
  link: LinkView;
  canManageLink: boolean;
};

/** Everything the print and share buttons need. Makes the customer's link if the bill has none yet. */
export async function receiptOptionsAction(slug: string, input: unknown): Promise<ReceiptOptions | Denied> {
  try {
    const o = await open(slug, "receipts.share", receiptRef, input);
    if (!o.ok) return o;
    const loaded = await loadForMember(o.ctx, o.data.kind, o.data.id);
    if (!loaded) return NOT_FOUND;
    const shop = await receiptShop(o.ctx.shop.id);
    const link = linkView(await linkFor(loaded, shop, o.actor));
    const sold = loaded.source.sale.seller.name;
    return {
      ok: true,
      number: loaded.number,
      shopName: sold,
      fileName: receiptFileName(sold, loaded.number),
      timeZone: shop.timeZone,
      format: shop.settings.format,
      language: shop.settings.language,
      action: shop.settings.action,
      mobile: loaded.customer.mobile,
      email: loaded.customer.email,
      emailReady: emailConfigured() || process.env.NODE_ENV !== "production",
      message: messageFor(loaded, sold, link),
      link,
      canManageLink: can(o.ctx, "receipts.links"),
    };
  } catch (error) {
    return failed("options", error);
  }
}

/** Notes that a print window, WhatsApp or the share sheet was opened. What happened after that is not known. */
export async function receiptEventAction(slug: string, input: unknown): Promise<ReceiptResult> {
  try {
    const o = await open(slug, "receipts.share", receiptEventSchema, input);
    if (!o.ok) return o;
    const loaded = await loadForMember(o.ctx, o.data.kind, o.data.id);
    if (!loaded) return NOT_FOUND;
    const number = o.data.mobile ? whatsappNumber(o.data.mobile) : null;
    await recordDelivery(loaded.ref, o.actor, {
      method: ({ print_opened: "print", whatsapp_opened: "whatsapp", file_shared: "share" } as const)[o.data.event],
      status: o.data.event,
      recipient: number ? maskMobile(number) : "",
      detail: o.data.format === "a4" ? "A4" : (o.data.format ?? ""),
    });
    refresh();
    return { ok: true };
  } catch (error) {
    return failed("event", error);
  }
}

export async function emailReceiptAction(slug: string, input: unknown): Promise<ReceiptResult> {
  try {
    const o = await open(slug, "receipts.share", receiptEmailSchema, input);
    if (!o.ok) return o;
    const r = await emailReceipt(o.ctx, o.actor, o.data);
    refresh();
    return { ok: r.ok, message: r.message, fieldErrors: r.field ? { [r.field]: r.message } : undefined };
  } catch (error) {
    return failed("email", error);
  }
}

/** Turns the customer's link off, or swaps it for a new one. */
export async function changeLinkAction(slug: string, input: unknown): Promise<{ ok: true; message: string; link: LinkView; text: string } | Denied> {
  try {
    const o = await open(slug, "receipts.links", receiptRef.extend({ change: z.enum(["revoke", "replace"]) }), input);
    if (!o.ok) return o;
    const loaded = await loadForMember(o.ctx, o.data.kind, o.data.id);
    if (!loaded) return NOT_FOUND;
    const shop = await receiptShop(o.ctx.shop.id);
    const replace = o.data.change === "replace";
    let link: LinkView = { status: "revoked" };
    if (replace) link = linkView(await receiptLink(loaded.ref, o.actor, shop.settings.linkDays, { replace: true }));
    else await revokeLink(loaded.ref, o.actor);
    await recordDelivery(loaded.ref, o.actor, { method: "link", status: replace ? "link_replaced" : "link_revoked" });
    await audit({ shopId: o.ctx.shop.id, actorId: o.ctx.userId, action: "receipt.link_changed", targetType: "sale", targetId: String(loaded.ref.docId), targetLabel: loaded.number, details: { change: replace ? "replaced" : "revoked" } });
    refresh();
    return { ok: true, message: replace ? "New link made. The old one no longer opens." : "The link no longer opens.", link, text: messageFor(loaded, loaded.source.sale.seller.name, link) };
  } catch (error) {
    return failed("link", error);
  }
}

export async function saveReceiptSettingsAction(slug: string, input: unknown): Promise<ReceiptResult> {
  try {
    const o = await open(slug, "settings.manage", receiptSettingsSchema, input);
    if (!o.ok) return o;
    await Shop.updateOne({ _id: o.ctx.shop.id }, { receipts: o.data });
    await audit({ shopId: o.ctx.shop.id, actorId: o.ctx.userId, action: "receipt.settings_changed", targetType: "shop", targetId: String(o.ctx.shop.id), targetLabel: o.ctx.shop.displayName });
    refresh();
    return { ok: true, message: "Saved. Bills printed or shared from now on use these settings. Amounts on past bills do not change." };
  } catch (error) {
    return failed("settings", error);
  }
}
