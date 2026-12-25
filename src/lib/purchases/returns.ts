import "server-only";
import { Types } from "mongoose";
import { formatPaise } from "@/lib/inventory/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { GoodsReceipt, PurchaseInvoice, PurchaseReturn, SupplierAllocation, type ReturnLine } from "@/models/Purchasing";
import { documentNumber, inBranches, itemLabel, itemOf, loadVariants, oid, shopToday, stockLines } from "./common";
import type { ReturnCondition } from "./constants";
import type { AllocationLine, LedgerLine } from "./effects";
import { returnValue } from "./money";
import { post, type PostResult } from "./posting";
import type { RefundInput, ReturnInput } from "./validation";

/**
 * Goods sent back. Stock leaves through the inventory engine, which refuses
 * pairs that are not there. If the receipt is billed, the return is worth what
 * those pairs were billed at: it first reduces that invoice, and the rest is
 * credit with the supplier until it is refunded or used on another bill.
 */
export async function createReturn(ctx: WorkspaceContext, input: ReturnInput, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can record returns to suppliers." };
  const receipt = await GoodsReceipt.findOne({ _id: oid(input.receiptId), ...inBranches(ctx) }).lean();
  if (!receipt) return { ok: false, message: "This goods receipt was not found." };
  const today = await shopToday(ctx);
  if (input.date > today) return { ok: false, field: "date", message: "The return date cannot be in the future." };
  if (input.date < receipt.receivedDate) return { ok: false, field: "date", message: "The return cannot be before the goods were received." };

  return post(ctx, { supplierId: receipt.supplierId, type: "return", requestKey: input.requestKey, actorName }, async () => {
    const fresh = await GoodsReceipt.findOne({ _id: receipt._id, shopId: ctx.shop.id }).lean();
    if (!fresh || fresh.status !== "posted") return { ok: false, message: "This receipt has been reversed." };
    const invoice = fresh.invoiceId ? await PurchaseInvoice.findOne({ _id: fresh.invoiceId, shopId: ctx.shop.id, status: "confirmed" }).lean() : null;

    const lines: ReturnLine[] = [];
    for (const want of input.lines) {
      const line = fresh.lines.find((l) => String(l.variantId) === want.variantId);
      if (!line) return { ok: false, field: "lines", message: "An item is not on this receipt. Reload the page." };
      const eligible = line.acceptedQty - line.returnedQty;
      if (want.quantity > eligible) return { ok: false, field: "lines", message: `${itemLabel(line)}: only ${eligible} can still be returned.` };
      const billed = invoice?.lines.find((l) => String(l.receiptId) === String(fresh._id) && String(l.variantId) === want.variantId);
      lines.push({
        ...itemOf(line),
        quantity: want.quantity,
        condition: want.condition as ReturnCondition,
        valuePaise: billed ? returnValue(billed.totalPaise, billed.quantity, billed.returnedQty, want.quantity) : 0,
      });
    }

    const value = lines.reduce((s, l) => s + l.valuePaise, 0);
    const toInvoice = invoice ? Math.min(value, Math.max(0, invoice.outstandingPaise)) : 0;
    if (input.refundAmount > value - toInvoice) {
      return { ok: false, field: "refundAmount", message: `The supplier can refund at most ${formatPaise(value - toInvoice)} for this return.` };
    }

    const number = await documentNumber(ctx, "PRN");
    const _id = new Types.ObjectId();
    const refunds = input.refundAmount > 0 ? [{ id: new Types.ObjectId(), date: input.date, amountPaise: input.refundAmount, method: input.refundMethod, reference: input.creditNoteRef, byName: actorName }] : [];
    const ledger: LedgerLine[] = [];
    if (value > 0) ledger.push({ date: input.date, type: "return", amountPaise: -value, refId: _id, refNumber: number, note: input.reason });
    if (input.refundAmount > 0) ledger.push({ date: input.date, type: "refund", amountPaise: input.refundAmount, refId: _id, refNumber: number, note: "Refund received with the return" });
    const allocations: AllocationLine[] = toInvoice > 0 ? [{ sourceType: "return", sourceId: _id, targetType: "invoice", targetId: invoice!._id, amountPaise: toInvoice }] : [];
    const qty = lines.reduce((s, l) => s + l.quantity, 0);
    const branch = { id: String(fresh.branchId), name: fresh.branchName };

    return {
      type: "return",
      label: `${number} to ${fresh.supplierName}`,
      result: {
        id: _id,
        message: `${number}: ${qty} ${qty === 1 ? "pair" : "pairs"} returned and taken out of stock${value ? `, worth ${formatPaise(value)}` : ". No bill yet, so no money changes"}.`,
      },
      stock: { lines: stockLines(lines, branch, "purchase_return", await loadVariants(ctx, lines.map((l) => l.variantId))), reason: `Return to supplier: ${input.reason}`, reference: number },
      payload: {
        return: {
          _id,
          branchId: fresh.branchId,
          branchName: fresh.branchName,
          supplierName: fresh.supplierName,
          number,
          receiptId: fresh._id,
          receiptNumber: fresh.number,
          invoiceId: invoice?._id ?? null,
          invoiceNumber: invoice?.number ?? "",
          date: input.date,
          lines,
          reason: input.reason,
          creditNoteRef: input.creditNoteRef,
          valuePaise: value,
          refunds,
          refundedPaise: input.refundAmount,
          unallocatedPaise: value - toInvoice - input.refundAmount,
          status: "posted",
          createdByName: actorName,
        },
        receiptIds: [fresh._id],
        invoiceIds: invoice ? [invoice._id] : [],
        allocations,
        ledger,
      },
    };
  });
}

const findReturn = (ctx: WorkspaceContext, id: string) => (Types.ObjectId.isValid(id) ? PurchaseReturn.findOne({ _id: oid(id), ...inBranches(ctx) }).lean() : Promise.resolve(null));

export async function recordRefund(ctx: WorkspaceContext, input: RefundInput, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can record refunds." };
  const ret = await findReturn(ctx, input.returnId);
  if (!ret) return { ok: false, message: "This return was not found." };
  if (input.date > (await shopToday(ctx)) || input.date < ret.date) return { ok: false, field: "date", message: "Choose a date between the return and today." };
  return post(ctx, { supplierId: ret.supplierId, type: "refund", requestKey: input.requestKey, actorName }, async () => {
    const fresh = await findReturn(ctx, input.returnId);
    if (!fresh || fresh.status !== "posted") return { ok: false, message: "This return has been reversed." };
    if (input.amount > fresh.unallocatedPaise) return { ok: false, field: "amount", message: `Only ${formatPaise(fresh.unallocatedPaise)} of this return is waiting to be refunded.` };
    return {
      type: "refund",
      label: fresh.number,
      result: { id: fresh._id, message: `Refund of ${formatPaise(input.amount)} recorded.` },
      payload: {
        refund: { returnId: fresh._id, refund: { id: new Types.ObjectId(), date: input.date, amountPaise: input.amount, method: input.method as never, reference: input.reference, byName: actorName } },
        ledger: [{ date: input.date, type: "refund", amountPaise: input.amount, refId: fresh._id, refNumber: fresh.number, note: input.reference ? `Ref ${input.reference}` : "" }],
      },
    };
  });
}

/** Undoes a return entered by mistake: the pairs come back into stock and the credit is reversed. */
export async function reverseReturn(ctx: WorkspaceContext, returnId: string, reason: string, requestKey: string, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can reverse returns." };
  const ret = await findReturn(ctx, returnId);
  if (!ret) return { ok: false, message: "This return was not found." };
  const today = await shopToday(ctx);
  return post(ctx, { supplierId: ret.supplierId, type: "return_reversal", requestKey, actorName }, async () => {
    const fresh = await findReturn(ctx, returnId);
    if (!fresh || fresh.status !== "posted") return { ok: false, message: "This return is already reversed." };
    if (fresh.refunds.length) return { ok: false, message: "A refund was received for this return, so it cannot be reversed. Record a balance adjustment instead." };
    const rows = await SupplierAllocation.find({ shopId: ctx.shop.id, supplierId: fresh.supplierId, sourceType: "return", sourceId: fresh._id }).lean();
    const net = new Map<string, AllocationLine>();
    for (const r of rows) {
      const k = `${r.targetType}:${r.targetId}`;
      const at = net.get(k) ?? { sourceType: "return" as const, sourceId: fresh._id, targetType: r.targetType, targetId: r.targetId, amountPaise: 0 };
      at.amountPaise -= r.amountPaise;
      net.set(k, at);
    }
    const branch = { id: String(fresh.branchId), name: fresh.branchName };
    return {
      type: "return_reversal",
      label: fresh.number,
      result: { id: fresh._id, message: `${fresh.number} reversed and its pairs are back in stock.` },
      stock: { lines: stockLines(fresh.lines, branch, "purchase_return_reversal"), reason: `Return reversed: ${reason}`, reference: fresh.number },
      payload: {
        reverseReturn: { id: fresh._id, reason },
        receiptIds: [fresh.receiptId],
        invoiceIds: fresh.invoiceId ? [fresh.invoiceId] : [],
        allocations: [...net.values()].filter((a) => a.amountPaise !== 0),
        ledger: fresh.valuePaise > 0 ? [{ date: today, type: "return_reversal", amountPaise: fresh.valuePaise, refId: fresh._id, refNumber: fresh.number, note: reason }] : [],
      },
    };
  });
}
