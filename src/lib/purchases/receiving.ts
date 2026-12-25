import "server-only";
import { Types } from "mongoose";
import { MAX_QUANTITY, normalizeKey } from "@/lib/inventory/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { GoodsReceipt, PurchaseInvoice, PurchaseReturn, type ReceiptLine } from "@/models/Purchasing";
import { acceptedLines, actingBranch, documentNumber, findSupplier, inBranches, itemLabel, itemOf, loadVariants, oid, shopToday, stockLines, supplierClosed } from "./common";
import { MAX_DOCUMENT_TOTAL, addDays } from "./constants";
import { buildInvoice, paymentParts, type BillLine } from "./invoices";
import { findOrder } from "./orders";
import { post, type PostResult } from "./posting";
import { unitCostPaise, type DirectInput, type ReceiveInput } from "./validation";

/**
 * Goods coming in. Only accepted pairs are added to stock, through the
 * inventory engine; rejected and damaged pairs are written on the receipt and
 * stay pending on the order.
 */

const pairs = (n: number) => `${n} ${n === 1 ? "pair" : "pairs"}`;

export async function receiveGoods(ctx: WorkspaceContext, input: ReceiveInput, actorName: string): Promise<PostResult> {
  const order = await findOrder(ctx, input.orderId);
  if (!order) return { ok: false, message: "This purchase order was not found." };
  // Goods go into the branch that ordered them; moving them afterwards is a stock transfer.
  if (input.branchId !== String(order.branchId)) return { ok: false, field: "branchId", message: "Goods are received at the branch named on the order." };
  const branch = actingBranch(ctx, input.branchId);
  if (!branch || !can(ctx, "purchases.receive")) return { ok: false, field: "branchId", message: "You cannot receive goods at that branch." };
  const today = await shopToday(ctx);
  if (input.receivedDate > today) return { ok: false, field: "receivedDate", message: "The receiving date cannot be in the future." };

  return post(ctx, { supplierId: order.supplierId, type: "receipt", requestKey: input.requestKey, actorName }, async () => {
    const fresh = await findOrder(ctx, input.orderId);
    if (!fresh || !["ordered", "partial"].includes(fresh.status)) {
      return { ok: false, message: fresh?.status === "draft" ? "Confirm this order before receiving against it." : "Nothing is pending on this order." };
    }
    const deliveryKey = input.deliveryRef ? normalizeKey(input.deliveryRef) : "";
    if (deliveryKey) {
      const same = await GoodsReceipt.findOne({ shopId: ctx.shop.id, supplierId: fresh.supplierId, deliveryKey, status: "posted" }).select("number").lean();
      if (same) return { ok: false, field: "deliveryRef", message: `Delivery ${input.deliveryRef} from this supplier was already received as ${same.number}.` };
    }
    const byVariant = new Map(fresh.lines.map((l) => [String(l.variantId), l]));
    const lines: ReceiptLine[] = [];
    for (const got of input.lines) {
      if (got.accepted + got.rejected === 0) continue;
      const line = byVariant.get(got.variantId);
      if (!line) return { ok: false, field: "lines", message: "An item is not on this order. Reload the page." };
      const pending = line.quantity - line.receivedQty;
      if (got.accepted > pending) {
        return { ok: false, field: "lines", message: `${itemLabel(line)}: only ${pairs(Math.max(0, pending))} still pending, so ${got.accepted} cannot be accepted.` };
      }
      if (got.rejected > 0 && !got.rejectReason) return { ok: false, field: "lines", message: `${itemLabel(line)}: say why ${pairs(got.rejected)} were rejected.` };
      lines.push({
        ...itemOf(line),
        unitCostPaise: line.unitCostPaise,
        discountBp: line.discountBp,
        gstRate: line.gstRate,
        acceptedQty: got.accepted,
        rejectedQty: got.rejected,
        rejectReason: got.rejected ? got.rejectReason : "",
        returnedQty: 0,
      });
    }
    const accepted = lines.reduce((s, l) => s + l.acceptedQty, 0);
    const rejected = lines.reduce((s, l) => s + l.rejectedQty, 0);
    const number = await documentNumber(ctx, "GRN");
    const receiptId = new Types.ObjectId();
    return {
      type: "receipt",
      label: `${number} for ${fresh.number}`,
      result: {
        id: receiptId,
        message: `${number}: ${pairs(accepted)} added to stock at ${branch.name}${rejected ? `, ${pairs(rejected)} rejected` : ""}.`,
      },
      stock: {
        lines: stockLines(acceptedLines(lines), branch, "purchase", await loadVariants(ctx, lines.map((l) => l.variantId))),
        reason: `Received against ${fresh.number}`,
        reference: number,
      },
      payload: {
        receipt: {
          _id: receiptId,
          branchId: oid(branch.id),
          branchName: branch.name,
          supplierName: fresh.supplierName,
          number,
          orderId: fresh._id,
          orderNumber: fresh.number,
          receivedDate: input.receivedDate,
          deliveryRef: input.deliveryRef,
          deliveryKey,
          lines,
          notes: input.notes,
          receivedBy: oid(ctx.userId),
          receivedByName: actorName,
          status: "posted",
        },
      },
    };
  });
}

/** A purchase made without an order: receipt, stock, invoice and any payment as one operation. */
export async function directPurchase(ctx: WorkspaceContext, input: DirectInput, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can record purchases." };
  const branch = actingBranch(ctx, input.branchId);
  if (!branch) return { ok: false, field: "branchId", message: "Choose an active branch." };
  const supplier = await findSupplier(ctx, input.supplierId);
  if (!supplier) return { ok: false, field: "supplierId", message: "This supplier was not found." };
  const closed = supplierClosed(supplier);
  if (closed) return { ok: false, field: "supplierId", message: closed };
  const today = await shopToday(ctx);
  if (input.invoiceDate > today) return { ok: false, field: "invoiceDate", message: "The invoice date cannot be in the future." };

  return post(ctx, { supplierId: supplier._id, type: "direct", requestKey: input.requestKey, actorName }, async () => {
    const variants = await loadVariants(ctx, input.lines.map((l) => l.variantId));
    const receiptId = new Types.ObjectId();
    const bill: BillLine[] = [];
    for (const l of input.lines) {
      const v = variants.get(l.variantId);
      if (!v || !v.sellable) return { ok: false, field: "lines", message: "An item is inactive, archived or no longer exists. Remove it and try again." };
      if (l.quantity > MAX_QUANTITY) return { ok: false, field: "lines", message: "That quantity is too large." };
      const unit = unitCostPaise(l.unitCost);
      if (unit === null) return { ok: false, field: "lines", message: `Enter the cost of ${itemLabel(v)} in rupees.` };
      bill.push({ ...itemOf(v), receiptId, quantity: l.quantity, unitCostPaise: unit, discountBp: l.discount, gstRate: l.gstRate ?? v.gstRate });
    }

    const grn = await documentNumber(ctx, "GRN");
    const deliveryKey = input.deliveryRef ? normalizeKey(input.deliveryRef) : "";
    if (deliveryKey && (await GoodsReceipt.exists({ shopId: ctx.shop.id, supplierId: supplier._id, deliveryKey, status: "posted" }))) {
      return { ok: false, field: "deliveryRef", message: `Delivery ${input.deliveryRef} from this supplier was already received.` };
    }
    const built = await buildInvoice(ctx, supplier, {
      ...input,
      dueDate: input.dueDate || addDays(input.invoiceDate, supplier.paymentTermDays),
      branch,
      lines: bill,
      receipts: [{ _id: receiptId, number: grn, orderId: null, orderNumber: "" }],
      actorName,
    });
    if (!built.ok) return built;
    const invoice = built.invoice;
    if (invoice.totalPaise > MAX_DOCUMENT_TOTAL) return { ok: false, field: "lines", message: "This purchase is too large. Split it." };
    if (input.paidNow > invoice.totalPaise) return { ok: false, field: "paidNow", message: "The amount paid is more than the invoice total. Record the extra as a separate advance." };

    let paid: Awaited<ReturnType<typeof paymentParts>> | null = null;
    if (input.paidNow > 0) {
      paid = await paymentParts(ctx, supplier, {
        date: input.invoiceDate,
        amountPaise: input.paidNow,
        method: input.method,
        reference: input.reference,
        notes: `Paid with ${invoice.number}`,
        allocations: [{ targetType: "invoice", targetId: invoice._id, amountPaise: input.paidNow }],
        actorName,
      });
      if (!paid.ok) return paid;
    }

    const lines: ReceiptLine[] = bill.map((l) => ({
      ...itemOf(l),
      unitCostPaise: l.unitCostPaise,
      discountBp: l.discountBp,
      gstRate: l.gstRate,
      acceptedQty: l.quantity,
      rejectedQty: 0,
      rejectReason: "",
      returnedQty: 0,
    }));
    const total = invoice.totals.quantity;
    return {
      type: "direct",
      label: `${invoice.number} from ${supplier.name}`,
      result: { id: invoice._id, message: `${invoice.number} recorded: ${pairs(total)} added to stock at ${branch.name}.` },
      stock: { lines: stockLines(acceptedLines(lines), branch, "purchase", variants), reason: `Direct purchase from ${supplier.name}`, reference: invoice.number },
      payload: {
        receipt: {
          _id: receiptId,
          branchId: oid(branch.id),
          branchName: branch.name,
          supplierName: supplier.name,
          number: grn,
          orderId: null,
          invoiceId: invoice._id,
          invoiceNumber: invoice.number,
          receivedDate: input.invoiceDate,
          deliveryRef: input.deliveryRef,
          deliveryKey,
          lines,
          notes: "Direct purchase",
          receivedBy: oid(ctx.userId),
          receivedByName: actorName,
          status: "posted",
        },
        invoice,
        payment: paid?.payment,
        allocations: paid?.allocations,
        ledger: [built.ledger, ...(paid ? [paid.ledger] : [])],
      },
    };
  });
}

/** Takes a wrongly entered receipt back out of stock. Refused once it is billed or returned, or if the pairs are gone. */
export async function reverseReceipt(ctx: WorkspaceContext, receiptId: string, reason: string, requestKey: string, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can reverse a receipt." };
  const receipt = Types.ObjectId.isValid(receiptId) ? await GoodsReceipt.findOne({ _id: oid(receiptId), ...inBranches(ctx) }).lean() : null;
  if (!receipt) return { ok: false, message: "This goods receipt was not found." };
  return post(ctx, { supplierId: receipt.supplierId, type: "receipt_reversal", requestKey, actorName }, async () => {
    const fresh = await GoodsReceipt.findOne({ _id: receipt._id, shopId: ctx.shop.id }).lean();
    if (!fresh || fresh.status !== "posted") return { ok: false, message: "This receipt is already reversed." };
    if (fresh.invoiceId && (await PurchaseInvoice.exists({ _id: fresh.invoiceId, shopId: ctx.shop.id, status: "confirmed" }))) {
      return { ok: false, message: `Cancel invoice ${fresh.invoiceNumber} before reversing this receipt.` };
    }
    if (await PurchaseReturn.exists({ shopId: ctx.shop.id, receiptId: fresh._id, status: "posted" })) return { ok: false, message: "Goods on this receipt have been returned. Reverse the return first." };
    const branch = { id: String(fresh.branchId), name: fresh.branchName };
    return {
      type: "receipt_reversal",
      label: fresh.number,
      result: { id: fresh._id, message: `${fresh.number} reversed and its pairs taken out of stock.` },
      stock: { lines: stockLines(acceptedLines(fresh.lines), branch, "purchase_reversal"), reason: `Receipt reversed: ${reason}`, reference: fresh.number },
      payload: { reverseReceipt: { id: fresh._id, reason }, orderIds: fresh.orderId ? [fresh.orderId] : [] },
    };
  });
}
