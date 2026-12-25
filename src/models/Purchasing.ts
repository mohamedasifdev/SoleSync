import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";
import type { LedgerType, OrderStatus, PaymentMethod, ReturnCondition, SupplyType, TaxMode } from "@/lib/purchases/constants";
import type { Totals } from "@/lib/purchases/money";

/**
 * Purchase documents. All money is integer paise; business dates are
 * YYYY-MM-DD strings in the shop's time zone.
 *
 * Invoices, payments, returns, ledger entries and allocations are financial
 * records: nothing edits their amounts or deletes them. A mistake is undone
 * by cancelling or reversing, which adds opposite entries. The paid,
 * outstanding, unused and received/returned figures on documents are caches,
 * always recalculated from those records (src/lib/purchases/effects.ts).
 */

const ref = { type: Schema.Types.ObjectId, required: true } as const;
const optionalRef = { type: Schema.Types.ObjectId, default: null } as const;
const money = { type: Number, default: 0 } as const;
const str = { type: String, default: "" } as const;

/** Names as they were when the document was made. */
const itemFields = {
  variantId: ref,
  productId: ref,
  productName: str,
  articleNumber: str,
  sku: str,
  size: str,
  colour: str,
  colourHex: str,
};

export type Item = {
  variantId: Types.ObjectId;
  productId: Types.ObjectId;
  productName: string;
  articleNumber: string;
  sku: string;
  size: string;
  colour: string;
  colourHex: string;
};

export type Priced = { unitCostPaise: number; discountBp: number; gstRate: number };

export type PricingFields = {
  taxMode: TaxMode;
  supplyType: SupplyType;
  invoiceDiscountPaise: number;
  chargesPaise: number;
  chargesGstRate: number;
  roundOff: boolean;
  totals: Totals;
};

const pricingFields = {
  taxMode: { type: String, default: "exclusive" },
  supplyType: { type: String, default: "intra" },
  invoiceDiscountPaise: money,
  chargesPaise: money,
  chargesGstRate: money,
  roundOff: { type: Boolean, default: true },
  totals: { type: Schema.Types.Mixed, required: true },
};

function model<T>(name: string, schema: Schema): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) ?? (mongoose.model(name, schema) as unknown as Model<T>);
}

const immutable = (schema: Schema, what: string) =>
  schema.pre(/^(update|findOneAnd|replace|delete)/, function refuse() {
    throw new Error(`${what} are append-only and cannot be changed or deleted.`);
  });

// --- Purchase orders -------------------------------------------------------------

export type OrderLine = Item & Priced & { quantity: number; receivedQty: number; rejectedQty: number };

export type OrderDoc = PricingFields & {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  branchName: string;
  supplierId: Types.ObjectId;
  supplierName: string;
  number: string;
  requestKey: string;
  status: OrderStatus;
  orderDate: string;
  expectedDate: string;
  lines: OrderLine[];
  notes: string;
  terms: string;
  revision: number;
  createdBy: Types.ObjectId;
  createdByName: string;
  confirmedAt: Date | null;
  confirmedByName: string;
  cancelledAt: Date | null;
  cancelReason: string;
  createdAt: Date;
  updatedAt: Date;
};

const orderSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    branchName: str,
    supplierId: ref,
    supplierName: str,
    number: { type: String, required: true },
    requestKey: { type: String, required: true },
    status: { type: String, enum: ["draft", "ordered", "partial", "received", "cancelled"], default: "draft" },
    orderDate: { type: String, required: true },
    expectedDate: str,
    lines: [{ _id: false, ...itemFields, quantity: money, receivedQty: money, rejectedQty: money, unitCostPaise: money, discountBp: money, gstRate: money }],
    ...pricingFields,
    notes: str,
    terms: str,
    revision: money,
    createdBy: ref,
    createdByName: str,
    confirmedAt: { type: Date, default: null },
    confirmedByName: str,
    cancelledAt: { type: Date, default: null },
    cancelReason: str,
  },
  { timestamps: true },
);
orderSchema.index({ shopId: 1, number: 1 }, { unique: true });
orderSchema.index({ shopId: 1, requestKey: 1 }, { unique: true });
orderSchema.index({ shopId: 1, status: 1, orderDate: -1 });
orderSchema.index({ shopId: 1, supplierId: 1, orderDate: -1 });
orderSchema.index({ shopId: 1, "lines.variantId": 1 });
export const PurchaseOrder = model<OrderDoc>("PurchaseOrder", orderSchema);

// --- Goods receipts --------------------------------------------------------------

export type ReceiptLine = Item & Priced & { acceptedQty: number; rejectedQty: number; rejectReason: string; returnedQty: number };

export type ReceiptDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  branchName: string;
  supplierId: Types.ObjectId;
  supplierName: string;
  number: string;
  orderId: Types.ObjectId | null;
  orderNumber: string;
  invoiceId: Types.ObjectId | null;
  invoiceNumber: string;
  receivedDate: string;
  deliveryRef: string;
  deliveryKey: string;
  lines: ReceiptLine[];
  notes: string;
  receivedBy: Types.ObjectId;
  receivedByName: string;
  status: "posted" | "reversed";
  reverseReason: string;
  createdAt: Date;
};

const receiptSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    branchName: str,
    supplierId: ref,
    supplierName: str,
    number: { type: String, required: true },
    orderId: optionalRef,
    orderNumber: str,
    invoiceId: optionalRef,
    invoiceNumber: str,
    receivedDate: { type: String, required: true },
    deliveryRef: str,
    deliveryKey: str,
    lines: [{ _id: false, ...itemFields, unitCostPaise: money, discountBp: money, gstRate: money, acceptedQty: money, rejectedQty: money, rejectReason: str, returnedQty: money }],
    notes: str,
    receivedBy: ref,
    receivedByName: str,
    status: { type: String, enum: ["posted", "reversed"], default: "posted" },
    reverseReason: str,
  },
  { timestamps: true },
);
receiptSchema.index({ shopId: 1, number: 1 }, { unique: true });
// One posted receipt per supplier delivery note.
receiptSchema.index({ shopId: 1, supplierId: 1, deliveryKey: 1 }, { unique: true, partialFilterExpression: { status: "posted", deliveryKey: { $gt: "" } } });
receiptSchema.index({ shopId: 1, branchId: 1, receivedDate: -1 });
receiptSchema.index({ shopId: 1, supplierId: 1, receivedDate: -1 });
receiptSchema.index({ shopId: 1, orderId: 1 });
receiptSchema.index({ shopId: 1, "lines.variantId": 1 });
export const GoodsReceipt = model<ReceiptDoc>("GoodsReceipt", receiptSchema);

// --- Purchase invoices -----------------------------------------------------------

export type InvoiceLine = Item &
  Priced & {
    receiptId: Types.ObjectId;
    quantity: number;
    returnedQty: number;
    grossPaise: number;
    discountPaise: number;
    invoiceDiscountPaise: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalPaise: number;
  };

export type InvoiceDoc = PricingFields & {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  branchName: string;
  supplierId: Types.ObjectId;
  supplierName: string;
  supplierGstin: string;
  number: string;
  supplierInvoiceNo: string;
  supplierInvoiceKey: string;
  invoiceDate: string;
  dueDate: string;
  orderIds: Types.ObjectId[];
  orderNumbers: string[];
  receiptIds: Types.ObjectId[];
  receiptNumbers: string[];
  lines: InvoiceLine[];
  totalPaise: number;
  paidPaise: number;
  creditedPaise: number;
  outstandingPaise: number;
  paymentStatus: "unpaid" | "partial" | "paid";
  status: "confirmed" | "cancelled";
  notes: string;
  cancelReason: string;
  createdByName: string;
  createdAt: Date;
};

const invoiceSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    branchName: str,
    supplierId: ref,
    supplierName: str,
    supplierGstin: str,
    number: { type: String, required: true },
    supplierInvoiceNo: { type: String, required: true },
    supplierInvoiceKey: { type: String, required: true },
    invoiceDate: { type: String, required: true },
    dueDate: { type: String, required: true },
    orderIds: [Schema.Types.ObjectId],
    orderNumbers: [String],
    receiptIds: [Schema.Types.ObjectId],
    receiptNumbers: [String],
    lines: [
      {
        _id: false,
        ...itemFields,
        receiptId: ref,
        quantity: money,
        returnedQty: money,
        unitCostPaise: money,
        discountBp: money,
        gstRate: money,
        grossPaise: money,
        discountPaise: money,
        invoiceDiscountPaise: money,
        taxablePaise: money,
        cgstPaise: money,
        sgstPaise: money,
        igstPaise: money,
        totalPaise: money,
      },
    ],
    ...pricingFields,
    totalPaise: money,
    paidPaise: money,
    creditedPaise: money,
    outstandingPaise: money,
    paymentStatus: { type: String, enum: ["unpaid", "partial", "paid"], default: "unpaid" },
    status: { type: String, enum: ["confirmed", "cancelled"], default: "confirmed" },
    notes: str,
    cancelReason: str,
    createdByName: str,
  },
  { timestamps: true },
);
invoiceSchema.index({ shopId: 1, number: 1 }, { unique: true });
// The same supplier invoice cannot be entered twice. A cancelled one frees its number.
invoiceSchema.index({ shopId: 1, supplierId: 1, supplierInvoiceKey: 1 }, { unique: true, partialFilterExpression: { status: "confirmed" } });
invoiceSchema.index({ shopId: 1, supplierId: 1, invoiceDate: -1 });
invoiceSchema.index({ shopId: 1, status: 1, dueDate: 1 });
invoiceSchema.index({ shopId: 1, invoiceDate: -1 });
export const PurchaseInvoice = model<InvoiceDoc>("PurchaseInvoice", invoiceSchema);

// --- Payments --------------------------------------------------------------------

export type PaymentDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  supplierId: Types.ObjectId;
  supplierName: string;
  number: string;
  date: string;
  amountPaise: number;
  method: PaymentMethod;
  reference: string;
  referenceKey: string;
  notes: string;
  unallocatedPaise: number;
  status: "posted" | "void";
  voidReason: string;
  createdBy: Types.ObjectId;
  createdByName: string;
  createdAt: Date;
};

const paymentSchema = new Schema(
  {
    shopId: ref,
    supplierId: ref,
    supplierName: str,
    number: { type: String, required: true },
    date: { type: String, required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    method: { type: String, required: true },
    reference: str,
    referenceKey: str,
    notes: str,
    unallocatedPaise: money,
    status: { type: String, enum: ["posted", "void"], default: "posted" },
    voidReason: str,
    createdBy: ref,
    createdByName: str,
  },
  { timestamps: true },
);
paymentSchema.index({ shopId: 1, number: 1 }, { unique: true });
paymentSchema.index({ shopId: 1, supplierId: 1, method: 1, referenceKey: 1 }, { unique: true, partialFilterExpression: { status: "posted", referenceKey: { $gt: "" } } });
paymentSchema.index({ shopId: 1, date: -1 });
paymentSchema.index({ shopId: 1, supplierId: 1, date: -1 });
export const SupplierPayment = model<PaymentDoc>("SupplierPayment", paymentSchema);

// --- Returns ---------------------------------------------------------------------

export type ReturnLine = Item & { quantity: number; condition: ReturnCondition; valuePaise: number };
export type Refund = { id: Types.ObjectId; date: string; amountPaise: number; method: PaymentMethod; reference: string; byName: string };

export type ReturnDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  branchName: string;
  supplierId: Types.ObjectId;
  supplierName: string;
  number: string;
  receiptId: Types.ObjectId;
  receiptNumber: string;
  invoiceId: Types.ObjectId | null;
  invoiceNumber: string;
  date: string;
  lines: ReturnLine[];
  reason: string;
  creditNoteRef: string;
  valuePaise: number;
  refunds: Refund[];
  refundedPaise: number;
  unallocatedPaise: number;
  status: "posted" | "reversed";
  reverseReason: string;
  createdByName: string;
  createdAt: Date;
};

const returnSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    branchName: str,
    supplierId: ref,
    supplierName: str,
    number: { type: String, required: true },
    receiptId: ref,
    receiptNumber: str,
    invoiceId: optionalRef,
    invoiceNumber: str,
    date: { type: String, required: true },
    lines: [{ _id: false, ...itemFields, quantity: money, condition: str, valuePaise: money }],
    reason: str,
    creditNoteRef: str,
    valuePaise: money,
    refunds: [{ _id: false, id: ref, date: str, amountPaise: money, method: str, reference: str, byName: str }],
    refundedPaise: money,
    unallocatedPaise: money,
    status: { type: String, enum: ["posted", "reversed"], default: "posted" },
    reverseReason: str,
    createdByName: str,
  },
  { timestamps: true },
);
returnSchema.index({ shopId: 1, number: 1 }, { unique: true });
returnSchema.index({ shopId: 1, supplierId: 1, date: -1 });
returnSchema.index({ shopId: 1, receiptId: 1 });
returnSchema.index({ shopId: 1, invoiceId: 1 });
export const PurchaseReturn = model<ReturnDoc>("PurchaseReturn", returnSchema);

// --- Ledger and allocations (append-only) ----------------------------------------

export type LedgerDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  supplierId: Types.ObjectId;
  date: string;
  type: LedgerType;
  /** Signed. Positive: the shop owes more. Negative: the shop owes less. */
  amountPaise: number;
  refId: Types.ObjectId | null;
  refNumber: string;
  note: string;
  postingId: Types.ObjectId;
  line: number;
  createdByName: string;
  createdAt: Date;
};

const ledgerSchema = new Schema(
  {
    shopId: ref,
    supplierId: ref,
    date: { type: String, required: true },
    type: { type: String, required: true },
    amountPaise: { type: Number, required: true },
    refId: optionalRef,
    refNumber: str,
    note: str,
    postingId: ref,
    line: { type: Number, required: true },
    createdByName: str,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
ledgerSchema.index({ postingId: 1, line: 1 }, { unique: true });
ledgerSchema.index({ shopId: 1, supplierId: 1, date: 1, createdAt: 1 });
immutable(ledgerSchema, "Supplier ledger entries");
export const SupplierLedgerEntry = model<LedgerDoc>("SupplierLedgerEntry", ledgerSchema);

/**
 * Money from a payment, a return credit or an account credit put against a
 * bill (an invoice, or the account's own opening dues). Undone by a negative row.
 */
export type AllocationDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  supplierId: Types.ObjectId;
  sourceType: "payment" | "return" | "account";
  sourceId: Types.ObjectId | null;
  targetType: "invoice" | "account";
  targetId: Types.ObjectId | null;
  amountPaise: number;
  postingId: Types.ObjectId;
  line: number;
  createdAt: Date;
};

const allocationSchema = new Schema(
  {
    shopId: ref,
    supplierId: ref,
    sourceType: { type: String, enum: ["payment", "return", "account"], required: true },
    sourceId: optionalRef,
    targetType: { type: String, enum: ["invoice", "account"], required: true },
    targetId: optionalRef,
    amountPaise: { type: Number, required: true },
    postingId: ref,
    line: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
allocationSchema.index({ postingId: 1, line: 1 }, { unique: true });
allocationSchema.index({ shopId: 1, supplierId: 1 });
allocationSchema.index({ targetId: 1 });
allocationSchema.index({ sourceId: 1 });
immutable(allocationSchema, "Payment allocations");
export const SupplierAllocation = model<AllocationDoc>("SupplierAllocation", allocationSchema);

// --- Postings --------------------------------------------------------------------

export type PostingType =
  | "opening"
  | "receipt"
  | "receipt_reversal"
  | "direct"
  | "invoice"
  | "invoice_cancel"
  | "payment"
  | "payment_void"
  | "credit_apply"
  | "adjustment"
  | "return"
  | "return_reversal"
  | "refund";

/**
 * The record of one purchase operation, written before anything it does. Its
 * payload holds everything needed to carry the operation out (with the ids of
 * the documents it creates), so an interrupted operation is finished later
 * with the same result. key makes a repeated request harmless.
 */
export type PostingDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  supplierId: Types.ObjectId;
  key: string;
  type: PostingType;
  status: "pending" | "applied" | "failed";
  payload: Record<string, unknown>;
  result: { id: string; message: string };
  failure: string;
  actorId: Types.ObjectId;
  actorName: string;
  createdAt: Date;
  updatedAt: Date;
};

const postingSchema = new Schema(
  {
    shopId: ref,
    supplierId: ref,
    key: { type: String, required: true },
    type: { type: String, required: true },
    status: { type: String, enum: ["pending", "applied", "failed"], default: "pending" },
    payload: { type: Schema.Types.Mixed, required: true },
    result: { id: str, message: str },
    failure: str,
    actorId: ref,
    actorName: str,
  },
  { timestamps: true, minimize: false },
);
postingSchema.index({ shopId: 1, key: 1 }, { unique: true });
postingSchema.index({ shopId: 1, supplierId: 1, status: 1 });
postingSchema.index({ shopId: 1, status: 1, updatedAt: 1 });
export const PurchasePosting = model<PostingDoc>("PurchasePosting", postingSchema);

/** Variants that appear on a purchase order or receipt, so product edits keep them. */
export async function purchasedVariantIds(shopId: Types.ObjectId, by: { variantIds?: Types.ObjectId[]; productId?: Types.ObjectId }) {
  const match = by.productId ? { shopId, "lines.productId": by.productId } : { shopId, "lines.variantId": { $in: by.variantIds ?? [] } };
  const [a, b] = await Promise.all([PurchaseOrder.distinct("lines.variantId", match), GoodsReceipt.distinct("lines.variantId", match)]);
  return [...new Set([...a, ...b].map(String))];
}

export const PURCHASE_MODELS = [PurchaseOrder, GoodsReceipt, PurchaseInvoice, SupplierPayment, PurchaseReturn, SupplierLedgerEntry, SupplierAllocation, PurchasePosting];
