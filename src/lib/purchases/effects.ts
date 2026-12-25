import "server-only";
import { Types, type ClientSession, type Model } from "mongoose";
import {
  GoodsReceipt,
  PurchaseInvoice,
  PurchaseOrder,
  PurchaseReturn,
  SupplierAllocation,
  SupplierLedgerEntry,
  SupplierPayment,
  type AllocationDoc,
  type LedgerDoc,
  type PostingDoc,
  type PostingType,
  type Refund,
} from "@/models/Purchasing";

/**
 * What each posting does once its stock change (if any) has been made. Every
 * step is safe to repeat: documents and entries are created only if missing
 * (by ids fixed in the payload, or by posting and line), and the figures
 * cached on documents are recalculated from the records, never incremented.
 */

export type Session = ClientSession | null;

export type AllocationLine = Pick<AllocationDoc, "sourceType" | "sourceId" | "targetType" | "targetId" | "amountPaise">;
export type LedgerLine = Pick<LedgerDoc, "date" | "type" | "amountPaise" | "refId" | "refNumber" | "note">;

/** Everything a posting may carry. Each type fills the parts it needs. */
export type Payload = {
  receipt?: Record<string, unknown> & { _id: Types.ObjectId };
  invoice?: Record<string, unknown> & { _id: Types.ObjectId };
  payment?: Record<string, unknown> & { _id: Types.ObjectId };
  return?: Record<string, unknown> & { _id: Types.ObjectId };
  ledger?: LedgerLine[];
  allocations?: AllocationLine[];
  /** Documents whose cached figures change. */
  orderIds?: Types.ObjectId[];
  receiptIds?: Types.ObjectId[];
  invoiceIds?: Types.ObjectId[];
  paymentIds?: Types.ObjectId[];
  returnIds?: Types.ObjectId[];
  cancelInvoice?: { id: Types.ObjectId; reason: string };
  voidPayment?: { id: Types.ObjectId; reason: string };
  reverseReceipt?: { id: Types.ObjectId; reason: string };
  reverseReturn?: { id: Types.ObjectId; reason: string };
  refund?: { returnId: Types.ObjectId; refund: Refund };
};

async function createOnce<T>(model: Model<T>, key: Record<string, unknown>, doc: Record<string, unknown>, session: Session) {
  if (await model.exists(key).session(session)) return;
  await model.create([doc] as never, { session: session ?? undefined });
}

export async function applyEffects(posting: PostingDoc, session: Session) {
  const p = posting.payload as Payload;
  const { shopId, supplierId } = posting;
  const own = { shopId, supplierId };
  const opts = { session: session ?? undefined };

  if (p.receipt) await createOnce(GoodsReceipt, { _id: p.receipt._id }, { ...p.receipt, ...own }, session);
  if (p.invoice) {
    await createOnce(PurchaseInvoice, { _id: p.invoice._id }, { ...p.invoice, ...own }, session);
    await GoodsReceipt.updateMany({ ...own, _id: { $in: p.invoice.receiptIds as Types.ObjectId[] } }, { invoiceId: p.invoice._id, invoiceNumber: p.invoice.number }, opts);
  }
  if (p.payment) await createOnce(SupplierPayment, { _id: p.payment._id }, { ...p.payment, ...own }, session);
  if (p.return) await createOnce(PurchaseReturn, { _id: p.return._id }, { ...p.return, ...own }, session);

  if (p.cancelInvoice) {
    await PurchaseInvoice.updateOne({ ...own, _id: p.cancelInvoice.id }, { status: "cancelled", cancelReason: p.cancelInvoice.reason }, opts);
    await GoodsReceipt.updateMany({ ...own, invoiceId: p.cancelInvoice.id }, { invoiceId: null, invoiceNumber: "" }, opts);
  }
  if (p.voidPayment) await SupplierPayment.updateOne({ ...own, _id: p.voidPayment.id }, { status: "void", voidReason: p.voidPayment.reason }, opts);
  if (p.reverseReceipt) await GoodsReceipt.updateOne({ ...own, _id: p.reverseReceipt.id }, { status: "reversed", reverseReason: p.reverseReceipt.reason }, opts);
  if (p.reverseReturn) await PurchaseReturn.updateOne({ ...own, _id: p.reverseReturn.id }, { status: "reversed", reverseReason: p.reverseReturn.reason }, opts);
  if (p.refund) {
    await PurchaseReturn.updateOne({ ...own, _id: p.refund.returnId, "refunds.id": { $ne: p.refund.refund.id } }, { $push: { refunds: p.refund.refund } }, opts);
  }

  for (const [line, entry] of (p.ledger ?? []).entries()) {
    await createOnce(SupplierLedgerEntry, { postingId: posting._id, line }, { ...entry, ...own, postingId: posting._id, line, createdByName: posting.actorName }, session);
  }
  for (const [line, a] of (p.allocations ?? []).entries()) {
    await createOnce(SupplierAllocation, { postingId: posting._id, line }, { ...a, ...own, postingId: posting._id, line }, session);
  }

  await refreshFigures(shopId, supplierId, p, session);
}

/** Recalculates the cached figures of the documents a posting touched. */
async function refreshFigures(shopId: Types.ObjectId, supplierId: Types.ObjectId, p: Payload, session: Session) {
  const opts = { session: session ?? undefined };
  const own = { shopId, supplierId };
  const ids = (list: (Types.ObjectId | null | undefined)[]) => [...new Set(list.filter(Boolean).map(String))].map((s) => new Types.ObjectId(s));

  const receiptIds = ids([...(p.receiptIds ?? []), p.receipt?._id]);
  if (receiptIds.length) {
    // Returned pairs per receipt and variant, from the returns that stand.
    const returns = await PurchaseReturn.find({ ...own, receiptId: { $in: receiptIds }, status: "posted" }).session(session).lean();
    const returned = new Map<string, number>();
    for (const r of returns) for (const l of r.lines) returned.set(`${r.receiptId}:${l.variantId}`, (returned.get(`${r.receiptId}:${l.variantId}`) ?? 0) + l.quantity);
    for (const receipt of await GoodsReceipt.find({ ...own, _id: { $in: receiptIds } }).session(session).lean()) {
      const lines = receipt.lines.map((l) => ({ ...l, returnedQty: returned.get(`${receipt._id}:${l.variantId}`) ?? 0 }));
      await GoodsReceipt.updateOne({ ...own, _id: receipt._id }, { lines }, opts);
    }
  }

  const invoiceIds = ids([...(p.invoiceIds ?? []), p.invoice?._id, p.cancelInvoice?.id, ...(p.allocations ?? []).map((a) => (a.targetType === "invoice" ? a.targetId : null))]);
  if (invoiceIds.length) {
    const rows = await SupplierAllocation.find({ ...own, targetType: "invoice", targetId: { $in: invoiceIds } }).session(session).lean();
    const returns = await PurchaseReturn.find({ ...own, invoiceId: { $in: invoiceIds }, status: "posted" }).session(session).lean();
    for (const inv of await PurchaseInvoice.find({ ...own, _id: { $in: invoiceIds } }).session(session).lean()) {
      const mine = rows.filter((r) => String(r.targetId) === String(inv._id));
      const paid = mine.filter((r) => r.sourceType !== "return").reduce((s, r) => s + r.amountPaise, 0);
      const credited = mine.filter((r) => r.sourceType === "return").reduce((s, r) => s + r.amountPaise, 0);
      const outstanding = inv.status === "cancelled" ? 0 : inv.totalPaise - paid - credited;
      const lines = inv.lines.map((l) => ({
        ...l,
        returnedQty: returns
          .filter((r) => String(r.invoiceId) === String(inv._id) && String(r.receiptId) === String(l.receiptId))
          .flatMap((r) => r.lines)
          .filter((x) => String(x.variantId) === String(l.variantId))
          .reduce((s, x) => s + x.quantity, 0),
      }));
      await PurchaseInvoice.updateOne(
        { ...own, _id: inv._id },
        { lines, paidPaise: paid, creditedPaise: credited, outstandingPaise: outstanding, paymentStatus: outstanding <= 0 ? "paid" : outstanding < inv.totalPaise ? "partial" : "unpaid" },
        opts,
      );
    }
  }

  const sources = (type: "payment" | "return") => (p.allocations ?? []).map((a) => (a.sourceType === type ? a.sourceId : null));
  const paymentIds = ids([...(p.paymentIds ?? []), p.payment?._id, p.voidPayment?.id, ...sources("payment")]);
  for (const id of paymentIds) {
    const payment = await SupplierPayment.findOne({ ...own, _id: id }).session(session).lean();
    if (!payment) continue;
    const used = (await SupplierAllocation.find({ ...own, sourceType: "payment", sourceId: id }).session(session).lean()).reduce((s, r) => s + r.amountPaise, 0);
    await SupplierPayment.updateOne({ ...own, _id: id }, { unallocatedPaise: payment.status === "void" ? 0 : payment.amountPaise - used }, opts);
  }

  const returnIds = ids([...(p.returnIds ?? []), p.return?._id, p.reverseReturn?.id, p.refund?.returnId, ...sources("return")]);
  for (const id of returnIds) {
    const ret = await PurchaseReturn.findOne({ ...own, _id: id }).session(session).lean();
    if (!ret) continue;
    const used = (await SupplierAllocation.find({ ...own, sourceType: "return", sourceId: id }).session(session).lean()).reduce((s, r) => s + r.amountPaise, 0);
    const refunded = ret.refunds.reduce((s, r) => s + r.amountPaise, 0);
    await PurchaseReturn.updateOne({ ...own, _id: id }, { refundedPaise: refunded, unallocatedPaise: ret.status === "reversed" ? 0 : ret.valuePaise - refunded - used }, opts);
  }

  const orderIds = ids([...(p.orderIds ?? []), p.receipt?.orderId as Types.ObjectId | null | undefined]);
  for (const id of orderIds) {
    const order = await PurchaseOrder.findOne({ ...own, _id: id }).session(session).lean();
    if (!order) continue;
    const receipts = await GoodsReceipt.find({ ...own, orderId: id, status: "posted" }).session(session).lean();
    const all = receipts.flatMap((r) => r.lines);
    const sum = (variantId: Types.ObjectId, k: "acceptedQty" | "rejectedQty") => all.filter((l) => String(l.variantId) === String(variantId)).reduce((s, l) => s + l[k], 0);
    const lines = order.lines.map((l) => ({ ...l, receivedQty: sum(l.variantId, "acceptedQty"), rejectedQty: sum(l.variantId, "rejectedQty") }));
    const status = order.status === "cancelled" ? "cancelled" : lines.every((l) => l.receivedQty >= l.quantity) ? "received" : lines.some((l) => l.receivedQty > 0) ? "partial" : "ordered";
    await PurchaseOrder.updateOne({ ...own, _id: id }, { lines, status }, opts);
  }
}

export const AUDIT_CHANGE: Record<PostingType, string> = {
  opening: "added the opening balance of",
  receipt: "received goods on",
  receipt_reversal: "reversed goods receipt",
  direct: "recorded direct purchase",
  invoice: "recorded purchase invoice",
  invoice_cancel: "cancelled purchase invoice",
  payment: "recorded payment",
  payment_void: "reversed payment",
  credit_apply: "applied supplier credit on",
  adjustment: "adjusted the balance of",
  return: "returned goods on",
  return_reversal: "reversed purchase return",
  refund: "recorded a refund on",
};
