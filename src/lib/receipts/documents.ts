import "server-only";
import { Types } from "mongoose";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { returnDetail, saleDetail, type ReturnView, type SaleView } from "@/lib/sales/queries";
import type { ReceiptKind } from "@/models/Receipts";
import { Sale, SalesReturn, type SaleDoc, type SalesReturnDoc } from "@/models/Sales";
import { Shop } from "@/models/Shop";
import { receiptLink, type Actor, type DocRef, type LinkState } from "./links";
import { recordDelivery } from "./deliveries";
import { documentLogoUrl } from "./logo";
import { buildReceipt, type ReceiptDoc, type ReceiptSource } from "./model";
import { qrImage } from "./qr";
import { receiptSettings, type ReceiptLanguage, type ReceiptSettings } from "./settings";

/**
 * Reads a saved bill or return and describes it as a document. Only reads:
 * printing, downloading or sharing a bill never writes to the bill, its stock
 * or its money.
 */

const COSTS = "-lines.costPaise -lines.costSource -lockToken -lockedUntil";
const view = <T,>(doc: unknown) => JSON.parse(JSON.stringify(doc)) as T;
const oneSale = async (shopId: Types.ObjectId, id: unknown) => {
  const doc = await Sale.findOne({ _id: id as Types.ObjectId, shopId }).select(COSTS).lean<SaleDoc>();
  return doc && view<SaleView>(doc);
};

export type LoadedReceipt = { ref: DocRef; source: ReceiptSource; number: string; totalPaise: number; customer: { mobile: string; email: string } };

async function load(shopId: Types.ObjectId, kind: ReceiptKind, id: Types.ObjectId): Promise<LoadedReceipt | null> {
  if (kind === "sale") {
    const sale = await oneSale(shopId, id);
    if (!sale) return null;
    const returns = await SalesReturn.find({ shopId, saleId: id }).select("kind number createdAt totals refunds").sort({ createdAt: 1 }).lean<SalesReturnDoc[]>();
    return {
      ref: { shopId, branchId: new Types.ObjectId(sale.branchId), kind, docId: id, number: sale.number },
      source: { kind, sale, returns: view<ReturnView[]>(returns) },
      number: sale.number,
      totalPaise: sale.totals.totalPaise,
      customer: { mobile: sale.customer?.mobile ?? "", email: sale.customer?.email ?? "" },
    };
  }
  const doc = await SalesReturn.findOne({ _id: id, shopId }).select("-lines.costPaise -lines.costSource").lean<SalesReturnDoc>();
  const sale = doc && (await oneSale(shopId, doc.saleId));
  if (!doc || !sale) return null;
  const ret = view<ReturnView>(doc);
  return {
    ref: { shopId, branchId: doc.branchId, kind, docId: id, number: ret.number },
    source: { kind, ret, sale, replacement: doc.exchange ? await oneSale(shopId, doc.exchange.saleId) : null },
    number: ret.number,
    totalPaise: ret.totals.refundPaise,
    customer: { mobile: sale.customer?.mobile ?? "", email: sale.customer?.email ?? "" },
  };
}

/** For staff: the same rules decide who may open the bill itself. Anything else is not found. */
export async function loadForMember(ctx: WorkspaceContext, kind: unknown, id: unknown): Promise<LoadedReceipt | null> {
  if ((kind !== "sale" && kind !== "return") || typeof id !== "string" || !/^[0-9a-f]{24}$/i.test(id)) return null;
  const allowed = kind === "sale" ? await saleDetail(ctx, id) : await returnDetail(ctx, id);
  return allowed ? load(ctx.shop.id, kind, new Types.ObjectId(id)) : null;
}

/** For a customer whose link has been checked. */
export const loadForLink = (link: DocRef) => load(link.shopId, link.kind, link.docId);

export type ReceiptShop = { name: string; accent: string; email: string; timeZone: string; logoUrl: string | null; settings: ReceiptSettings; active: boolean };
export async function receiptShop(shopId: Types.ObjectId): Promise<ReceiptShop> {
  const shop = await Shop.findById(shopId).select("business branding preferences receipts status").lean();
  return {
    name: shop?.branding?.displayName ?? "",
    accent: shop?.branding?.accentColor ?? "",
    email: shop?.business?.email ?? "",
    timeZone: shop?.preferences?.timezone || "Asia/Kolkata",
    logoUrl: documentLogoUrl(shop?.branding?.logo?.url),
    settings: receiptSettings(shop?.receipts, shop?.preferences?.language),
    active: shop?.status === "active",
  };
}

/** What the print and share buttons start from. */
export async function receiptDefaults(ctx: WorkspaceContext) {
  const { action, format, language } = (await receiptShop(ctx.shop.id)).settings;
  return { action, format, language };
}

export function describe(loaded: LoadedReceipt, shop: ReceiptShop, o: { lang?: ReceiptLanguage; audience?: "customer" | "public"; url?: string | null } = {}): ReceiptDoc {
  return buildReceipt(loaded.source, { settings: shop.settings, shop, lang: o.lang, audience: o.audience, qr: o.url && shop.settings.showQr ? qrImage(o.url) : null });
}

/** The document's link, noting in its history when this made a new one. */
export async function linkFor(loaded: LoadedReceipt, shop: ReceiptShop, actor: Actor): Promise<LinkState> {
  const link = await receiptLink(loaded.ref, actor, shop.settings.linkDays).catch((e): LinkState => {
    // A bill must still print when its link cannot be made.
    console.error("[receipts] link not made", (e as Error).name);
    return { status: "unavailable" };
  });
  if (link.status === "active" && link.created) await recordDelivery(loaded.ref, actor, { method: "link", status: "link_created" });
  return link;
}

/** Everything a print or a PDF for staff needs. */
export async function memberDocument(ctx: WorkspaceContext, actor: Actor, kind: unknown, id: unknown, lang?: ReceiptLanguage) {
  const loaded = await loadForMember(ctx, kind, id);
  if (!loaded) return null;
  const shop = await receiptShop(ctx.shop.id);
  const link = shop.settings.showQr ? await linkFor(loaded, shop, actor) : null;
  return { loaded, shop, doc: describe(loaded, shop, { lang, url: link?.status === "active" ? link.url : null }) };
}
