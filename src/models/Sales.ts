import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";
import type { StockLineInput } from "@/lib/inventory/engine";
import type { SupplyType, TaxMode } from "@/lib/purchases/constants";
import type { DocumentType, GoodsCondition, PayMethod, ReturnKind, ReturnReason, SaleStatus } from "@/lib/sales/constants";
import type { Discount, ReversedAmounts, SaleAmounts, SaleTotals } from "@/lib/sales/pricing";

/**
 * Sales documents. All money is integer paise; business dates are YYYY-MM-DD
 * in the shop's time zone.
 *
 * - Sale: a completed bill, with its lines and payments as they were. Lines
 *   are embedded because they are never read or changed without their bill,
 *   and a bill is then written by one atomic insert.
 * - SalesReturn: goods or a bill given back (return, exchange, cancellation).
 *   An exchange points to its replacement Sale, and that Sale points back.
 * - CashEntry: every rupee received or refunded, one row per method. The sale
 *   payments and refunds in one append-only list, so a day's cash adds up.
 * - HeldBill: an unfinished cart. No stock or money moves until it is billed.
 * - SalePosting: the log that makes each operation happen exactly once.
 *
 * Sale, SalesReturn and CashEntry are financial records: the hooks below
 * refuse to delete them or change what was billed. A mistake is undone by a
 * return or a cancellation, which adds opposite records.
 */

const ref = { type: Schema.Types.ObjectId, required: true } as const;
const optionalRef = { type: Schema.Types.ObjectId, default: null } as const;
const money = { type: Number, default: 0 } as const;
const str = { type: String, default: "" } as const;

function model<T>(name: string, schema: Schema): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) ?? (mongoose.model(name, schema) as unknown as Model<T>);
}

/** Refuses deletes and replacements, and updates of anything but the named fields. */
function protect(schema: Schema, what: string, mutable: string[] = []) {
  schema.pre(/^(update|findOneAnd|replace|delete)/, function check(this: unknown) {
    const query = this as { op?: string; getUpdate?: () => Record<string, unknown> | null };
    const update = /^(update|findOneAndUpdate)/.test(query.op ?? "") ? query.getUpdate?.() : null;
    const paths = update ? Object.entries(update).flatMap(([k, v]) => (k.startsWith("$") ? Object.keys((v ?? {}) as object) : [k])) : [];
    const allowed = paths.length > 0 && paths.every((p) => p === "updatedAt" || p === "createdAt" || mutable.includes(p));
    if (!allowed) throw new Error(`${what} are permanent records and cannot be changed or deleted.`);
  });
}

const itemFields = { variantId: ref, productId: ref, productName: str, articleNumber: str, sku: str, size: str, sizeSystem: str, colour: str, colourHex: str };
export type SaleItem = { variantId: Types.ObjectId; productId: Types.ObjectId; productName: string; articleNumber: string; sku: string; size: string; sizeSystem: string; colour: string; colourHex: string };

const discountField = { kind: { type: String, default: "percent" }, value: money };

// --- Sales -----------------------------------------------------------------------

/** Where a line's cost came from: the last goods received, the product's purchase price, or unknown. */
export type CostSource = "receipt" | "product" | "none";

export type SaleLine = SaleItem &
  SaleAmounts & {
    quantity: number;
    hsnCode: string;
    gstRate: number;
    mrpPaise: number;
    /** The selling price on record, and the price charged. They differ only if someone allowed to changed it. */
    listPricePaise: number;
    unitPricePaise: number;
    discount: Discount;
    /** Per pair, before GST. Never leaves the server for roles without costs. */
    costPaise: number;
    costSource: CostSource;
    /** An exchanged pair of the same product, given at the price already paid. */
    priceKept: boolean;
  };

export type SalePaymentLine = {
  method: PayMethod | "exchange";
  amountPaise: number;
  reference: string;
  /** Cash only: what was handed over, and the change given. */
  receivedPaise: number;
  changePaise: number;
  /**
   * "manual": a person said the money arrived. "gateway" is reserved for a
   * real payment confirmation; nothing writes it today.
   */
  verification: "manual" | "gateway";
};

export type CustomerSnapshot = { name: string; mobile: string; email: string; address: string; gstin: string };

/** Shop details as they were, so a reprinted bill never changes. */
export type SellerSnapshot = { name: string; address: string; phone: string; gstin: string; gstStatus: string; state: string; branchName: string; branchCode: string; branchAddress: string; branchPhone: string };

export type ReturnedLine = { line: number; quantity: number };

/** A bill first made without internet. createdAt is when the server recorded it; soldAt is when it happened. */
export type OfflineOrigin = { reference: string; operationId: string; deviceId: Types.ObjectId; deviceName: string; soldAt: Date };

export type SaleDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  branchName: string;
  number: string;
  date: string;
  documentType: DocumentType;
  seller: SellerSnapshot;
  customerId: Types.ObjectId | null;
  customer: CustomerSnapshot | null;
  cashierId: Types.ObjectId;
  cashierName: string;
  lines: SaleLine[];
  billDiscount: Discount;
  taxMode: TaxMode;
  supplyType: SupplyType;
  placeOfSupply: string;
  totals: SaleTotals;
  payments: SalePaymentLine[];
  /** Who allowed a discount above the cashier's limit. */
  discountApprovedBy: string;
  notes: string;
  heldBillId: Types.ObjectId | null;
  /** Set on the replacement bill of an exchange. */
  exchangeOf: { saleId: Types.ObjectId; saleNumber: string; returnId: Types.ObjectId; returnNumber: string } | null;
  /** Absent on bills made online. */
  offline?: OfflineOrigin | null;
  // Caches, always recalculated from the returns that exist.
  status: SaleStatus;
  returned: ReturnedLine[];
  refundedPaise: number;
  lockToken: string;
  lockedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const saleSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    branchName: str,
    number: { type: String, required: true },
    date: { type: String, required: true },
    documentType: { type: String, enum: ["tax_invoice", "bill_of_supply", "bill"], required: true },
    seller: { type: Schema.Types.Mixed, required: true },
    customerId: optionalRef,
    customer: { type: Schema.Types.Mixed, default: null },
    cashierId: ref,
    cashierName: str,
    lines: [
      {
        _id: false,
        ...itemFields,
        quantity: money,
        hsnCode: str,
        gstRate: money,
        mrpPaise: money,
        listPricePaise: money,
        unitPricePaise: money,
        discount: discountField,
        grossPaise: money,
        discountPaise: money,
        billDiscountPaise: money,
        taxablePaise: money,
        cgstPaise: money,
        sgstPaise: money,
        igstPaise: money,
        totalPaise: money,
        payablePaise: money,
        costPaise: money,
        costSource: { type: String, enum: ["receipt", "product", "none"], default: "none" },
        priceKept: { type: Boolean, default: false },
      },
    ],
    billDiscount: discountField,
    taxMode: { type: String, required: true },
    supplyType: { type: String, required: true },
    placeOfSupply: str,
    totals: { type: Schema.Types.Mixed, required: true },
    payments: [{ _id: false, method: { type: String, required: true }, amountPaise: money, reference: str, receivedPaise: money, changePaise: money, verification: { type: String, enum: ["manual", "gateway"], default: "manual" } }],
    discountApprovedBy: str,
    notes: str,
    heldBillId: optionalRef,
    exchangeOf: { type: Schema.Types.Mixed, default: null },
    offline: { type: new Schema({ reference: { type: String, required: true }, operationId: { type: String, required: true }, deviceId: ref, deviceName: str, soldAt: { type: Date, required: true } }, { _id: false }), default: undefined },
    status: { type: String, enum: ["completed", "part_returned", "returned", "cancelled"], default: "completed" },
    returned: [{ _id: false, line: money, quantity: money }],
    refundedPaise: money,
    lockToken: str,
    lockedUntil: { type: Date, default: null },
  },
  { timestamps: true },
);
saleSchema.index({ shopId: 1, number: 1 }, { unique: true });
saleSchema.index({ shopId: 1, createdAt: -1 });
saleSchema.index({ shopId: 1, branchId: 1, date: -1, createdAt: -1 });
saleSchema.index({ shopId: 1, date: 1 });
saleSchema.index({ shopId: 1, cashierId: 1, createdAt: -1 });
saleSchema.index({ shopId: 1, customerId: 1, createdAt: -1 });
saleSchema.index({ shopId: 1, "lines.variantId": 1 });
saleSchema.index({ shopId: 1, "lines.productId": 1 });
// A held bill can become one sale only.
saleSchema.index({ shopId: 1, heldBillId: 1 }, { unique: true, partialFilterExpression: { heldBillId: { $type: "objectId" } } });
// Backs up the posting key: one offline bill can become one sale only.
saleSchema.index({ shopId: 1, "offline.operationId": 1 }, { unique: true, partialFilterExpression: { "offline.operationId": { $type: "string" } } });
protect(saleSchema, "Bills", ["status", "returned", "refundedPaise", "lockToken", "lockedUntil"]);
export const Sale = model<SaleDoc>("Sale", saleSchema);

// --- Returns, exchanges and cancellations ------------------------------------------

export type ReturnLine = SaleItem &
  ReversedAmounts & {
    /** Position of the line on the original bill. */
    line: number;
    quantity: number;
    gstRate: number;
    hsnCode: string;
    reason: ReturnReason | "cancelled";
    condition: GoodsCondition;
    restocked: boolean;
    costPaise: number;
    costSource: CostSource;
  };

export type ReturnTotals = ReversedAmounts & { quantity: number; roundOffPaise: number };

export type SalesReturnDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  kind: ReturnKind;
  number: string;
  date: string;
  saleId: Types.ObjectId;
  saleNumber: string;
  saleDate: string;
  /** Where the goods came back. */
  branchId: Types.ObjectId;
  branchName: string;
  customerId: Types.ObjectId | null;
  customerName: string;
  lines: ReturnLine[];
  totals: ReturnTotals;
  /** Money given back. Empty when an exchange used the whole value. */
  refunds: { method: PayMethod; amountPaise: number; reference: string }[];
  exchange: { saleId: Types.ObjectId; saleNumber: string; totalPaise: number; /** Above 0: the customer paid; below 0: refunded. */ differencePaise: number } | null;
  notes: string;
  createdBy: Types.ObjectId;
  createdByName: string;
  createdAt: Date;
};

const returnSchema = new Schema(
  {
    shopId: ref,
    kind: { type: String, enum: ["return", "exchange", "cancellation"], required: true },
    number: { type: String, required: true },
    date: { type: String, required: true },
    saleId: ref,
    saleNumber: str,
    saleDate: str,
    branchId: ref,
    branchName: str,
    customerId: optionalRef,
    customerName: str,
    lines: [
      {
        _id: false,
        ...itemFields,
        line: { type: Number, required: true },
        quantity: money,
        gstRate: money,
        hsnCode: str,
        reason: str,
        condition: str,
        restocked: { type: Boolean, default: false },
        refundPaise: money,
        taxablePaise: money,
        cgstPaise: money,
        sgstPaise: money,
        igstPaise: money,
        costPaise: money,
        costSource: str,
      },
    ],
    totals: { type: Schema.Types.Mixed, required: true },
    refunds: [{ _id: false, method: { type: String, required: true }, amountPaise: money, reference: str }],
    exchange: { type: Schema.Types.Mixed, default: null },
    notes: str,
    createdBy: ref,
    createdByName: str,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
returnSchema.index({ shopId: 1, number: 1 }, { unique: true });
returnSchema.index({ shopId: 1, createdAt: -1 });
returnSchema.index({ shopId: 1, branchId: 1, date: -1 });
returnSchema.index({ shopId: 1, date: 1 });
returnSchema.index({ shopId: 1, saleId: 1 });
returnSchema.index({ shopId: 1, customerId: 1, createdAt: -1 });
protect(returnSchema, "Returns");
export const SalesReturn = model<SalesReturnDoc>("SalesReturn", returnSchema);

// --- Money received and refunded ---------------------------------------------------

export type CashEntryDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  date: string;
  direction: "in" | "out";
  method: PayMethod;
  amountPaise: number;
  reference: string;
  verification: "manual" | "gateway";
  saleId: Types.ObjectId;
  returnId: Types.ObjectId | null;
  documentNumber: string;
  postingId: Types.ObjectId;
  line: number;
  recordedBy: Types.ObjectId;
  recordedByName: string;
  createdAt: Date;
};

const cashSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    date: { type: String, required: true },
    direction: { type: String, enum: ["in", "out"], required: true },
    method: { type: String, required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    reference: str,
    verification: { type: String, enum: ["manual", "gateway"], default: "manual" },
    saleId: ref,
    returnId: optionalRef,
    documentNumber: str,
    postingId: ref,
    line: { type: Number, required: true },
    recordedBy: ref,
    recordedByName: str,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
cashSchema.index({ postingId: 1, line: 1 }, { unique: true });
cashSchema.index({ shopId: 1, branchId: 1, date: 1 });
cashSchema.index({ shopId: 1, date: 1 });
cashSchema.index({ shopId: 1, saleId: 1 });
protect(cashSchema, "Payments and refunds");
export const CashEntry = model<CashEntryDoc>("CashEntry", cashSchema);

// --- Held bills --------------------------------------------------------------------

export type CartLine = { variantId: string; quantity: number; /** null: the price on record. */ unitPricePaise: number | null; discount: Discount };
export type Cart = { lines: CartLine[]; billDiscount: Discount; customerId: string; placeOfSupply: string; notes: string };

export type HeldApproval = {
  status: "none" | "requested" | "approved" | "declined";
  /** The bill's largest line discount when it was sent, in basis points. */
  discountBp: number;
  byName: string;
  byUserId: Types.ObjectId | null;
  at: Date | null;
};

export type HeldBillDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  requestKey: string;
  label: string;
  cart: Cart;
  /** For the list only. Prices are looked up again before billing. */
  summary: { pairs: number; totalPaise: number; items: string; customerName: string };
  approval: HeldApproval;
  status: "held" | "billed" | "cancelled";
  saleId: Types.ObjectId | null;
  saleNumber: string;
  createdBy: Types.ObjectId;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
};

const heldSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    requestKey: { type: String, required: true },
    label: str,
    cart: { type: Schema.Types.Mixed, required: true },
    summary: { type: Schema.Types.Mixed, required: true },
    approval: {
      status: { type: String, enum: ["none", "requested", "approved", "declined"], default: "none" },
      discountBp: money,
      byName: str,
      byUserId: optionalRef,
      at: { type: Date, default: null },
    },
    status: { type: String, enum: ["held", "billed", "cancelled"], default: "held" },
    saleId: optionalRef,
    saleNumber: str,
    createdBy: ref,
    createdByName: str,
  },
  { timestamps: true, minimize: false },
);
heldSchema.index({ shopId: 1, requestKey: 1 }, { unique: true });
heldSchema.index({ shopId: 1, branchId: 1, status: 1, updatedAt: -1 });
export const HeldBill = model<HeldBillDoc>("HeldBill", heldSchema);

// --- Postings ----------------------------------------------------------------------

export type PostingKind = "sale" | "return" | "exchange" | "cancellation";

/** Everything one operation writes, with ids and numbers already chosen, so running it again writes nothing twice. */
export type SalePayload = {
  sale?: Omit<SaleDoc, "createdAt" | "updatedAt" | "status" | "returned" | "refundedPaise" | "lockToken" | "lockedUntil">;
  salesReturn?: Omit<SalesReturnDoc, "createdAt">;
  cash: Omit<CashEntryDoc, "_id" | "createdAt" | "postingId" | "line">[];
  stock: { lines: StockLineInput[]; reason: string; reference: string } | null;
  heldBillId?: Types.ObjectId | null;
};

export type SalePostingDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  key: string;
  requestKey: string;
  kind: PostingKind;
  /** The original bill of a return, exchange or cancellation. */
  saleId: Types.ObjectId | null;
  /** claimed: nothing has happened yet. pending: written down, being carried out. applied: done. */
  status: "claimed" | "pending" | "applied";
  payload: SalePayload | null;
  result: { id: string; number: string; message: string } | null;
  actorId: Types.ObjectId;
  actorName: string;
  leaseUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const postingSchema = new Schema(
  {
    shopId: ref,
    key: { type: String, required: true },
    requestKey: str,
    kind: { type: String, enum: ["sale", "return", "exchange", "cancellation"], required: true },
    saleId: optionalRef,
    status: { type: String, enum: ["claimed", "pending", "applied"], default: "claimed" },
    payload: { type: Schema.Types.Mixed, default: null },
    result: { type: Schema.Types.Mixed, default: null },
    actorId: ref,
    actorName: str,
    leaseUntil: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);
postingSchema.index({ shopId: 1, key: 1 }, { unique: true });
postingSchema.index({ shopId: 1, status: 1, leaseUntil: 1 });
postingSchema.index({ shopId: 1, saleId: 1, status: 1 });
export const SalePosting = model<SalePostingDoc>("SalePosting", postingSchema);

export const SALES_MODELS = [Sale, SalesReturn, CashEntry, HeldBill, SalePosting];

/** Variants that were sold, so product edits keep them. */
export async function soldVariantIds(shopId: Types.ObjectId, variantIds: Types.ObjectId[]) {
  return (await Sale.distinct("lines.variantId", { shopId, "lines.variantId": { $in: variantIds } })).map(String);
}
