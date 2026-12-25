import { z } from "zod";
import { GST_RATES, MAX_QUANTITY, rupeesToPaise } from "@/lib/inventory/constants";
import { idempotencyKey, objectIdString } from "@/lib/inventory/validation";
import { MAX_LINES, MAX_UNIT_COST, PAYMENT_METHODS, PAYMENT_TERMS, RETURN_CONDITIONS, SUPPLY_TYPES, TAX_MODES } from "./constants";
import { percentToBp } from "./money";

/** Input schemas for suppliers and purchases. Money arrives as rupee text and leaves as integer paise. */

const text = (max: number, label: string) => z.string().trim().max(max, `${label} must be at most ${max} characters.`).default("");
const id = objectIdString;

export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s) && s >= "2000-01-01" && s <= "2100-01-01", "Choose a valid date.");
const optionalDate = z.union([dateString, z.literal("")]).default("");

/** Rupees as typed → paise. Empty is 0 unless a value is required. */
const amount = (label: string, { required = false, max = 100_000_000_00, signed = false } = {}) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .transform((v, ctx) => {
      let raw = String(v ?? "").trim();
      if (!raw) {
        if (required) ctx.addIssue({ code: "custom", message: `Enter the ${label}.` });
        return 0;
      }
      const negative = signed && raw.startsWith("-");
      if (negative) raw = raw.slice(1);
      const paise = rupeesToPaise(raw);
      if (paise === null || paise > max) {
        ctx.addIssue({ code: "custom", message: `Enter the ${label} in rupees, like 1299 or 1299.50.` });
        return 0;
      }
      return negative ? -paise : paise;
    });

const percent = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v, ctx) => {
    const bp = percentToBp(v);
    if (bp === null) ctx.addIssue({ code: "custom", message: "Use a discount from 0 to 100." });
    return bp ?? 0;
  });

const gstRate = z.coerce.number().refine((n) => (GST_RATES as readonly number[]).includes(n), "Choose a GST rate.");
const quantity = z.coerce.number().int("Use whole numbers.").min(1, "Use 1 or more.").max(MAX_QUANTITY);
const count = z.coerce.number().int("Use whole numbers.").min(0, "Use 0 or more.").max(MAX_QUANTITY);

const phone = z.string().trim().regex(/^(\+?[0-9][0-9 -]{6,18})?$/, "Enter a phone number with digits only.").default("");

export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Enter the supplier or company name.").max(120),
  contactPerson: text(80, "Contact person"),
  mobile: phone.refine((v) => v.replace(/\D/g, "").length >= 7, "Enter the mobile number."),
  altMobile: phone,
  email: z.union([z.string().trim().max(254).pipe(z.email("Enter a valid email address.")), z.literal("")]).default(""),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9])?$/, "A GSTIN has 15 characters, like 33ABCDE1234F1Z5.")
    .default(""),
  pan: z.string().trim().toUpperCase().regex(/^([A-Z]{5}\d{4}[A-Z])?$/, "A PAN looks like ABCDE1234F.").default(""),
  billingAddress: text(500, "Billing address"),
  shippingAddress: text(500, "Shipping address"),
  paymentTermDays: z.coerce.number().refine((n) => PAYMENT_TERMS.some((t) => t.value === n), "Choose payment terms."),
  creditLimit: amount("credit limit"),
  notes: text(2000, "Notes"),
  status: z.enum(["active", "inactive"]).default("active"),
});
export type SupplierInput = z.output<typeof supplierSchema>;

export const supplierCreateSchema = supplierSchema.extend({
  requestKey: idempotencyKey,
  openingBalance: amount("opening balance", { signed: true }),
});
export type SupplierCreateInput = z.output<typeof supplierCreateSchema>;

const pricing = {
  taxMode: z.enum(TAX_MODES.map((t) => t.value) as ["exclusive", "inclusive"]).default("exclusive"),
  supplyType: z.enum(SUPPLY_TYPES.map((t) => t.value) as ["intra", "inter", "none"]).default("intra"),
  invoiceDiscount: amount("discount"),
  charges: amount("additional charges"),
  chargesGstRate: gstRate.default(0),
  roundOff: z.boolean().default(true),
};

/** A line by variant. unitCost, discount and gstRate may be omitted by members who do not see costs. */
export const lineSchema = z.object({
  variantId: id,
  quantity,
  unitCost: z.union([z.string(), z.number()]).optional(),
  discount: percent,
  gstRate: gstRate.optional(),
});

const uniqueVariants = <T extends { variantId: string }>(lines: T[]) => new Set(lines.map((l) => l.variantId)).size === lines.length;
const linesOf = <S extends z.ZodType<{ variantId: string }>>(schema: S) =>
  z.array(schema).min(1, "Add at least one size with a quantity.").max(MAX_LINES, `Up to ${MAX_LINES} sizes per document.`).refine(uniqueVariants, "Each size and colour can be listed once.");

export const orderSchema = z
  .object({
    requestKey: idempotencyKey,
    orderId: z.union([id, z.literal("")]).default(""),
    revision: z.coerce.number().int().min(0).default(0),
    supplierId: z.union([id, z.literal("")]).refine(Boolean, "Choose a supplier."),
    branchId: z.union([id, z.literal("")]).refine(Boolean, "Choose the branch."),
    orderDate: dateString,
    expectedDate: optionalDate,
    notes: text(1000, "Notes"),
    terms: text(2000, "Terms"),
    lines: linesOf(lineSchema),
    ...pricing,
  })
  .refine((o) => !o.expectedDate || o.expectedDate >= o.orderDate, { path: ["expectedDate"], message: "Delivery cannot be before the order date." });
export type OrderInput = z.output<typeof orderSchema>;

export const receiveSchema = z.object({
  requestKey: idempotencyKey,
  orderId: id,
  branchId: id,
  receivedDate: dateString,
  deliveryRef: text(60, "Delivery reference"),
  notes: text(1000, "Notes"),
  lines: z
    .array(z.object({ variantId: id, accepted: count, rejected: count, rejectReason: text(200, "Reason") }))
    .max(MAX_LINES)
    .refine(uniqueVariants, "Each size and colour can be listed once.")
    .refine((l) => l.some((x) => x.accepted + x.rejected > 0), "Enter what arrived for at least one size."),
});
export type ReceiveInput = z.output<typeof receiveSchema>;

const invoiceHeader = {
  supplierInvoiceNo: z.string().trim().min(1, "Enter the supplier's invoice number.").max(60),
  invoiceDate: dateString,
  dueDate: optionalDate,
  notes: text(1000, "Notes"),
  ...pricing,
};

const paymentFields = {
  method: z.enum(PAYMENT_METHODS.map((m) => m.value) as ["cash", ...string[]], { message: "Choose how it was paid." }),
  reference: text(60, "Reference"),
};

export const invoiceSchema = z
  .object({
    requestKey: idempotencyKey,
    supplierId: id,
    receiptIds: z.array(id).min(1, "Choose at least one goods receipt.").max(50),
    lines: z.array(z.object({ receiptId: id, variantId: id, unitCost: z.union([z.string(), z.number()]), discount: percent, gstRate })).max(MAX_LINES),
    ...invoiceHeader,
  })
  .refine((i) => !i.dueDate || i.dueDate >= i.invoiceDate, { path: ["dueDate"], message: "The due date cannot be before the invoice date." });
export type InvoiceInput = z.output<typeof invoiceSchema>;

export const directSchema = z
  .object({
    requestKey: idempotencyKey,
    supplierId: z.union([id, z.literal("")]).refine(Boolean, "Choose a supplier."),
    branchId: z.union([id, z.literal("")]).refine(Boolean, "Choose the branch."),
    deliveryRef: text(60, "Delivery reference"),
    lines: linesOf(lineSchema),
    paidNow: amount("amount paid"),
    method: paymentFields.method.default("cash"),
    reference: paymentFields.reference,
    ...invoiceHeader,
  })
  .refine((i) => !i.dueDate || i.dueDate >= i.invoiceDate, { path: ["dueDate"], message: "The due date cannot be before the invoice date." });
export type DirectInput = z.output<typeof directSchema>;

const allocations = z
  .array(z.object({ invoiceId: z.union([id, z.literal("account")]), amount: amount("allocation") }))
  .max(500)
  .refine((a) => new Set(a.map((x) => x.invoiceId)).size === a.length, "Each bill can be listed once.");

export const paymentSchema = z.object({
  requestKey: idempotencyKey,
  supplierId: z.union([id, z.literal("")]).refine(Boolean, "Choose a supplier."),
  date: dateString,
  amount: amount("amount", { required: true }).refine((n) => n > 0, "Enter an amount above zero."),
  notes: text(500, "Notes"),
  allocations: allocations.default([]),
  ...paymentFields,
});
export type PaymentInput = z.output<typeof paymentSchema>;

export const applyCreditSchema = z.object({
  requestKey: idempotencyKey,
  supplierId: id,
  sourceType: z.enum(["payment", "return", "account"]),
  sourceId: z.union([id, z.literal("")]).default(""),
  allocations,
});
export type ApplyCreditInput = z.output<typeof applyCreditSchema>;

export const reasonSchema = z.object({
  requestKey: idempotencyKey,
  id,
  reason: z.string().trim().min(3, "Give a reason.").max(200),
});

export const adjustmentEntrySchema = z.object({
  requestKey: idempotencyKey,
  supplierId: id,
  date: dateString,
  kind: z.enum(["credit_note", "increase", "decrease"]),
  amount: amount("amount", { required: true }).refine((n) => n > 0, "Enter an amount above zero."),
  reference: text(60, "Reference"),
  reason: z.string().trim().min(3, "Give a reason.").max(200),
});
export type AdjustmentEntryInput = z.output<typeof adjustmentEntrySchema>;

export const returnSchema = z.object({
  requestKey: idempotencyKey,
  receiptId: id,
  date: dateString,
  reason: z.string().trim().min(3, "Give the reason for this return.").max(300),
  creditNoteRef: text(60, "Credit note"),
  refundAmount: amount("refund"),
  refundMethod: paymentFields.method.default("cash"),
  lines: z
    .array(z.object({ variantId: id, quantity, condition: z.enum(RETURN_CONDITIONS.map((c) => c.value) as ["damaged", ...string[]]) }))
    .min(1, "Enter a quantity to return for at least one size.")
    .max(MAX_LINES)
    .refine(uniqueVariants, "Each size and colour can be listed once."),
});
export type ReturnInput = z.output<typeof returnSchema>;

export const refundSchema = z.object({
  requestKey: idempotencyKey,
  returnId: id,
  date: dateString,
  amount: amount("refund", { required: true }).refine((n) => n > 0, "Enter an amount above zero."),
  ...paymentFields,
});
export type RefundInput = z.output<typeof refundSchema>;

export const unitCostPaise = (value: string | number | undefined) => {
  const p = rupeesToPaise(value ?? "");
  return p !== null && p <= MAX_UNIT_COST ? p : null;
};
