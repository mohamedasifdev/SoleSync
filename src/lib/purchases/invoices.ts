import "server-only";
import { Types } from "mongoose";
import { normalizeKey } from "@/lib/inventory/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { GoodsReceipt, PurchaseInvoice, PurchaseReturn, SupplierAllocation, SupplierPayment, type Item, type Priced } from "@/models/Purchasing";
import type { SupplierDoc } from "@/models/Supplier";
import { documentNumber, findSupplier, inBranches, itemLabel, itemOf, oid, shopToday } from "./common";
import { MAX_DOCUMENT_TOTAL, addDays, type PaymentMethod, type SupplyType, type TaxMode } from "./constants";
import type { AllocationLine, LedgerLine } from "./effects";
import { priceDocument } from "./money";
import { post, type PostResult } from "./posting";
import { unitCostPaise, type InvoiceInput } from "./validation";

export type BillLine = Item & Priced & { receiptId: Types.ObjectId; quantity: number };

type Refusal = { ok: false; message: string; field?: string };

type BillInput = {
  supplierInvoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  notes: string;
  taxMode: TaxMode;
  supplyType: SupplyType;
  invoiceDiscount: number;
  charges: number;
  chargesGstRate: number;
  roundOff: boolean;
  branch: { id: string; name: string };
  lines: BillLine[];
  receipts: { _id: Types.ObjectId; number: string; orderId: Types.ObjectId | null; orderNumber: string }[];
  actorName: string;
};

/** Prices an invoice and checks it is not a repeat of a supplier invoice already entered. */
export async function buildInvoice(ctx: WorkspaceContext, supplier: SupplierDoc, input: BillInput) {
  const key = normalizeKey(input.supplierInvoiceNo);
  const same = await PurchaseInvoice.findOne({ shopId: ctx.shop.id, supplierId: supplier._id, supplierInvoiceKey: key, status: "confirmed" }).select("number").lean();
  if (same) return { ok: false, field: "supplierInvoiceNo", message: `Invoice ${input.supplierInvoiceNo} from ${supplier.name} is already recorded as ${same.number}.` } as Refusal;
  const pricing = {
    taxMode: input.taxMode,
    supplyType: input.supplyType,
    invoiceDiscountPaise: input.invoiceDiscount,
    chargesPaise: input.charges,
    chargesGstRate: input.chargesGstRate,
    roundOff: input.roundOff,
  };
  const priced = priceDocument({ ...pricing, lines: input.lines });
  if (input.invoiceDiscount > priced.totals.grossPaise - priced.totals.discountPaise) {
    return { ok: false, field: "invoiceDiscount", message: "The invoice discount is more than the goods are worth." } as Refusal;
  }
  if (priced.totals.totalPaise <= 0) return { ok: false, field: "lines", message: "The invoice total must be above zero." } as Refusal;
  if (priced.totals.totalPaise > MAX_DOCUMENT_TOTAL) return { ok: false, field: "lines", message: "This invoice is too large." } as Refusal;

  const number = await documentNumber(ctx, "PUR");
  const _id = new Types.ObjectId();
  const unique = <T>(list: T[]) => [...new Map(list.filter(Boolean).map((x) => [String(x), x])).values()];
  const invoice = {
    _id,
    branchId: oid(input.branch.id),
    branchName: input.branch.name,
    supplierName: supplier.name,
    supplierGstin: supplier.gstin,
    number,
    supplierInvoiceNo: input.supplierInvoiceNo,
    supplierInvoiceKey: key,
    invoiceDate: input.invoiceDate,
    dueDate: input.dueDate,
    orderIds: unique(input.receipts.map((r) => r.orderId)) as Types.ObjectId[],
    orderNumbers: unique(input.receipts.map((r) => r.orderNumber)),
    receiptIds: input.receipts.map((r) => r._id),
    receiptNumbers: input.receipts.map((r) => r.number),
    lines: input.lines.map((l, i) => ({ ...itemOf(l), receiptId: l.receiptId, quantity: l.quantity, returnedQty: 0, unitCostPaise: l.unitCostPaise, discountBp: l.discountBp, gstRate: l.gstRate, ...priced.lines[i] })),
    ...pricing,
    totals: priced.totals,
    totalPaise: priced.totals.totalPaise,
    paidPaise: 0,
    creditedPaise: 0,
    outstandingPaise: priced.totals.totalPaise,
    paymentStatus: "unpaid",
    status: "confirmed",
    notes: input.notes,
    createdByName: input.actorName,
  };
  const ledger: LedgerLine = { date: input.invoiceDate, type: "invoice", amountPaise: invoice.totalPaise, refId: _id, refNumber: number, note: `Supplier invoice ${input.supplierInvoiceNo}` };
  return { ok: true as const, invoice, ledger };
}
  
/** A payment record, its allocations and its ledger entry. */
export async function paymentParts(
  ctx: WorkspaceContext,
  supplier: SupplierDoc,
  input: {
    date: string;
    amountPaise: number;
    method: string;
    reference: string;
    notes: string;
    allocations: Pick<AllocationLine, "targetType" | "targetId" | "amountPaise">[];
    actorName: string;
  },
) {
  const referenceKey = input.reference ? normalizeKey(input.reference) : "";
  if (referenceKey) {
    const same = await SupplierPayment.findOne({ shopId: ctx.shop.id, supplierId: supplier._id, method: input.method as PaymentMethod, referenceKey, status: "posted" }).select("number").lean();
    if (same) return { ok: false, field: "reference", message: `A payment with reference ${input.reference} is already recorded as ${same.number}.` } as Refusal;
  }
  const number = await documentNumber(ctx, "PAY");
  const _id = new Types.ObjectId();
  const used = input.allocations.reduce((s, a) => s + a.amountPaise, 0);
  return {
    ok: true as const,
    payment: {
      _id,
      supplierName: supplier.name,
      number,
      date: input.date,
      amountPaise: input.amountPaise,
      method: input.method as PaymentMethod,
      reference: input.reference,
      referenceKey,
      notes: input.notes,
      unallocatedPaise: input.amountPaise - used,
      status: "posted",
      createdBy: oid(ctx.userId),
      createdByName: input.actorName,
    },
    allocations: input.allocations.map((a) => ({ ...a, sourceType: "payment" as const, sourceId: _id })),
    ledger: { date: input.date, type: "payment" as const, amountPaise: -input.amountPaise, refId: _id, refNumber: number, note: input.reference ? `Ref ${input.reference}` : "" },
  };
}

/** Records a supplier's invoice for goods already received. Adds no stock. */
export async function createInvoice(ctx: WorkspaceContext, input: InvoiceInput, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can record invoices." };
  const supplier = await findSupplier(ctx, input.supplierId);
  if (!supplier) return { ok: false, message: "This supplier was not found." };
  const today = await shopToday(ctx);
  if (input.invoiceDate > today) return { ok: false, field: "invoiceDate", message: "The invoice date cannot be in the future." };

  return post(ctx, { supplierId: supplier._id, type: "invoice", requestKey: input.requestKey, actorName }, async () => {
    const receipts = await GoodsReceipt.find({ ...inBranches(ctx), supplierId: supplier._id, _id: { $in: input.receiptIds.map(oid) }, status: "posted" }).lean();
    if (receipts.length !== new Set(input.receiptIds).size) return { ok: false, field: "receiptIds", message: "A goods receipt was not found or has been reversed." };
    const billed = receipts.find((r) => r.invoiceId);
    if (billed) return { ok: false, field: "receiptIds", message: `${billed.number} is already on invoice ${billed.invoiceNumber}.` };
    if (new Set(receipts.map((r) => String(r.branchId))).size > 1) return { ok: false, field: "receiptIds", message: "Choose receipts of one branch for each invoice." };

    const priced = new Map(input.lines.map((l) => [`${l.receiptId}:${l.variantId}`, l]));
    const lines: BillLine[] = [];
    for (const r of receipts) {
      for (const l of r.lines) {
        // Bill what was accepted and is still here: rejected and returned pairs are not billed.
        const quantity = l.acceptedQty - l.returnedQty;
        if (quantity <= 0) continue;
        const given = priced.get(`${r._id}:${l.variantId}`);
        if (!given) return { ok: false, field: "lines", message: "The receipt changed. Reload the page." };
        const unit = unitCostPaise(given.unitCost);
        if (unit === null) return { ok: false, field: "lines", message: `Enter the cost of ${itemLabel(l)} in rupees.` };
        lines.push({ ...itemOf(l), receiptId: r._id, quantity, unitCostPaise: unit, discountBp: given.discount, gstRate: given.gstRate });
      }
    }
    if (lines.length === 0) return { ok: false, field: "receiptIds", message: "There is nothing to bill on these receipts." };

    const built = await buildInvoice(ctx, supplier, {
      ...input,
      dueDate: input.dueDate || addDays(input.invoiceDate, supplier.paymentTermDays),
      branch: { id: String(receipts[0].branchId), name: receipts[0].branchName },
      lines,
      receipts,
      actorName,
    });
    if (!built.ok) return built;
    return {
      type: "invoice",
      label: `${built.invoice.number} from ${supplier.name}`,
      result: { id: built.invoice._id, message: `${built.invoice.number} recorded. Stock was already added when the goods were received.` },
      payload: { invoice: built.invoice, ledger: [built.ledger] },
    };
  });
}

/** Cancels an invoice with a reversing ledger entry. Money paid against it becomes unused credit; stock is not changed. */
export async function cancelInvoice(ctx: WorkspaceContext, invoiceId: string, reason: string, requestKey: string, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can cancel invoices." };
  const invoice = Types.ObjectId.isValid(invoiceId) ? await PurchaseInvoice.findOne({ _id: oid(invoiceId), ...inBranches(ctx) }).lean() : null;
  if (!invoice) return { ok: false, message: "This invoice was not found." };
  const today = await shopToday(ctx);
  return post(ctx, { supplierId: invoice.supplierId, type: "invoice_cancel", requestKey, actorName }, async () => {
    const fresh = await PurchaseInvoice.findOne({ _id: invoice._id, shopId: ctx.shop.id }).lean();
    if (!fresh || fresh.status !== "confirmed") return { ok: false, message: "This invoice is already cancelled." };
    const returned = await PurchaseReturn.findOne({ shopId: ctx.shop.id, invoiceId: fresh._id, status: "posted" }).select("number").lean();
    if (returned) return { ok: false, message: `Reverse return ${returned.number} before cancelling this invoice.` };

    // Undo what is allocated to it, netted per source.
    const rows = await SupplierAllocation.find({ shopId: ctx.shop.id, supplierId: fresh.supplierId, targetType: "invoice", targetId: fresh._id }).lean();
    const net = new Map<string, AllocationLine>();
    for (const r of rows) {
      const k = `${r.sourceType}:${r.sourceId}`;
      const at = net.get(k) ?? { sourceType: r.sourceType, sourceId: r.sourceId, targetType: "invoice" as const, targetId: fresh._id, amountPaise: 0 };
      at.amountPaise -= r.amountPaise;
      net.set(k, at);
    }
    return {
      type: "invoice_cancel",
      label: fresh.number,
      result: { id: fresh._id, message: `${fresh.number} cancelled. The goods stay in stock; their receipts can be billed again.` },
      payload: {
        cancelInvoice: { id: fresh._id, reason },
        allocations: [...net.values()].filter((a) => a.amountPaise !== 0),
        ledger: [{ date: today, type: "invoice_cancel", amountPaise: -fresh.totalPaise, refId: fresh._id, refNumber: fresh.number, note: reason }],
      },
    };
  });
}
