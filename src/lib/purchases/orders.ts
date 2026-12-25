import "server-only";
import { Types } from "mongoose";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { audit } from "@/lib/rbac/audit";
import { PurchaseOrder, type OrderDoc, type OrderLine } from "@/models/Purchasing";
import { actingBranch, canSeePurchaseCosts, documentNumber, findSupplier, inBranches, itemOf, loadVariants, oid, supplierClosed } from "./common";
import { MAX_DOCUMENT_TOTAL } from "./constants";
import { priceDocument } from "./money";
import { ensurePurchaseIndexes, withSupplierLock, type PostResult } from "./posting";
import { unitCostPaise, type OrderInput } from "./validation";

/**
 * Purchase orders. An order never changes stock or balances: only receiving
 * and invoicing do. Members who do not see costs can draft quantities; the
 * prices then come from the product (or stay as the owner set them), and
 * anything price-related they send is ignored.
 */

const record = (ctx: WorkspaceContext, id: Types.ObjectId, number: string, change: string) =>
  audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "purchase.recorded", targetType: "purchase", targetId: String(id), targetLabel: number, details: { change } });

export function findOrder(ctx: WorkspaceContext, orderId: string) {
  if (!Types.ObjectId.isValid(orderId)) return Promise.resolve(null);
  return PurchaseOrder.findOne({ _id: oid(orderId), ...inBranches(ctx) }).lean();
}

export async function saveOrder(ctx: WorkspaceContext, input: OrderInput, actorName: string): Promise<PostResult> {
  await ensurePurchaseIndexes();
  const branch = actingBranch(ctx, input.branchId);
  if (!branch) return { ok: false, field: "branchId", message: "You cannot order for that branch." };
  const supplier = await findSupplier(ctx, input.supplierId);
  if (!supplier) return { ok: false, field: "supplierId", message: "This supplier was not found." };
  const closed = supplierClosed(supplier);
  if (closed) return { ok: false, field: "supplierId", message: closed };

  let current: OrderDoc | null = null;
  if (input.orderId) {
    current = await findOrder(ctx, input.orderId);
    if (!current) return { ok: false, message: "This purchase order was not found." };
    if (current.status !== "draft") return { ok: false, message: "Only a draft can be edited. Cancel this order and make a new one." };
  } else {
    const repeat = await PurchaseOrder.findOne({ shopId: ctx.shop.id, requestKey: input.requestKey }).lean();
    if (repeat) return { ok: true, id: String(repeat._id), message: `${repeat.number} saved.`, replayed: true };
  }

  const variants = await loadVariants(ctx, input.lines.map((l) => l.variantId));
  const costs = canSeePurchaseCosts(ctx);
  const before = new Map((current?.lines ?? []).map((l) => [String(l.variantId), l]));
  const lines: OrderLine[] = [];
  for (const l of input.lines) {
    const v = variants.get(l.variantId);
    if (!v) return { ok: false, field: "lines", message: "A product on this order no longer exists. Remove it and try again." };
    const kept = before.get(l.variantId);
    if (!v.sellable && !kept) return { ok: false, field: "lines", message: `${v.articleNumber} ${v.colour} size ${v.size} is inactive or archived.` };
    let unit = kept?.unitCostPaise ?? v.defaultCost;
    if (costs && l.unitCost !== undefined && l.unitCost !== "") {
      const paise = unitCostPaise(l.unitCost);
      if (paise === null) return { ok: false, field: "lines", message: `Enter the cost of ${v.articleNumber} size ${v.size} in rupees.` };
      unit = paise;
    }
    lines.push({
      ...itemOf(v),
      quantity: l.quantity,
      receivedQty: 0,
      rejectedQty: 0,
      unitCostPaise: unit,
      discountBp: costs ? l.discount : (kept?.discountBp ?? 0),
      gstRate: costs ? (l.gstRate ?? v.gstRate) : (kept?.gstRate ?? v.gstRate),
    });
  }

  const pricing = costs
    ? {
        taxMode: input.taxMode,
        supplyType: input.supplyType,
        invoiceDiscountPaise: input.invoiceDiscount,
        chargesPaise: input.charges,
        chargesGstRate: input.chargesGstRate,
        roundOff: input.roundOff,
      }
    : {
        taxMode: current?.taxMode ?? ("exclusive" as const),
        supplyType: current?.supplyType ?? (supplier.gstin ? ("intra" as const) : ("none" as const)),
        invoiceDiscountPaise: current?.invoiceDiscountPaise ?? 0,
        chargesPaise: current?.chargesPaise ?? 0,
        chargesGstRate: current?.chargesGstRate ?? 0,
        roundOff: current?.roundOff ?? true,
      };
  const { totals } = priceDocument({ ...pricing, lines });
  if (totals.totalPaise > MAX_DOCUMENT_TOTAL) return { ok: false, field: "lines", message: "This order is too large. Split it into smaller orders." };

  const doc = {
    ...pricing,
    totals,
    lines,
    branchId: oid(branch.id),
    branchName: branch.name,
    supplierId: supplier._id,
    supplierName: supplier.name,
    orderDate: input.orderDate,
    expectedDate: input.expectedDate,
    notes: input.notes,
    terms: input.terms,
  };

  if (current) {
    const saved = await PurchaseOrder.updateOne({ _id: current._id, shopId: ctx.shop.id, status: "draft", revision: input.revision }, { ...doc, revision: current.revision + 1 });
    if (saved.modifiedCount !== 1) return { ok: false, message: "Someone else changed this order. Reload the page and make your changes again." };
    await record(ctx, current._id, current.number, "edited draft order");
    return { ok: true, id: String(current._id), message: `${current.number} saved.` };
  }

  const number = await documentNumber(ctx, "PO");
  try {
    const created = await PurchaseOrder.create({ ...doc, shopId: ctx.shop.id, number, requestKey: input.requestKey, status: "draft", createdBy: oid(ctx.userId), createdByName: actorName });
    await record(ctx, created._id, number, "drafted order");
    return { ok: true, id: String(created._id), message: `${number} saved as a draft.` };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const repeat = await PurchaseOrder.findOne({ shopId: ctx.shop.id, requestKey: input.requestKey }).lean();
    if (!repeat) throw error;
    return { ok: true, id: String(repeat._id), message: `${repeat.number} saved.`, replayed: true };
  }
}

export async function confirmOrder(ctx: WorkspaceContext, orderId: string, revision: number, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.approve")) return { ok: false, message: "Only the shop owner can confirm purchase orders." };
  const order = await findOrder(ctx, orderId);
  if (!order) return { ok: false, message: "This purchase order was not found." };
  if (["ordered", "partial", "received"].includes(order.status)) return { ok: true, id: orderId, message: `${order.number} is already confirmed.`, replayed: true };
  const supplier = await findSupplier(ctx, String(order.supplierId));
  const closed = supplier ? supplierClosed(supplier) : "This supplier was not found.";
  if (closed) return { ok: false, message: closed };
  const res = await PurchaseOrder.updateOne(
    { _id: order._id, shopId: ctx.shop.id, status: "draft", revision },
    { status: "ordered", confirmedAt: new Date(), confirmedByName: actorName },
  );
  if (res.modifiedCount !== 1) return { ok: false, message: "This order changed while you were looking at it. Reload and check it again." };
  await record(ctx, order._id, order.number, "confirmed order");
  return { ok: true, id: orderId, message: `${order.number} confirmed. Stock is added when the goods are received.` };
}

export async function cancelOrder(ctx: WorkspaceContext, orderId: string, reason: string): Promise<PostResult> {
  if (!can(ctx, "purchases.approve")) return { ok: false, message: "Only the shop owner can cancel purchase orders." };
  const order = await findOrder(ctx, orderId);
  if (!order) return { ok: false, message: "This purchase order was not found." };
  // Under the supplier lock, so it cannot cross a delivery being received.
  return withSupplierLock(ctx.shop.id, order.supplierId, async (): Promise<PostResult> => {
    const res = await PurchaseOrder.updateOne(
      { _id: order._id, shopId: ctx.shop.id, status: { $in: ["draft", "ordered", "partial"] } },
      { status: "cancelled", cancelledAt: new Date(), cancelReason: reason },
    );
    if (res.modifiedCount !== 1) return { ok: false, message: "This order can no longer be cancelled." };
    await record(ctx, order._id, order.number, "cancelled order");
    return { ok: true, id: orderId, message: order.status === "partial" ? `${order.number}: the pending pairs are cancelled. Goods already received stay in stock.` : `${order.number} cancelled.` };
  });
}
