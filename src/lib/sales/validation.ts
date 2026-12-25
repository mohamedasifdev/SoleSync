import { z } from "zod";
import { rupeesToPaise } from "@/lib/inventory/constants";
import { objectIdString } from "@/lib/inventory/validation";
import { INDIAN_STATES } from "@/lib/shop/constants";
import { CANCEL_CONDITIONS, GOODS_CONDITIONS, MAX_BILL_LINES, MAX_LINE_QUANTITY, PAY_METHODS, RETURN_REASONS, mobileKey } from "./constants";

/** Input schemas for billing, returns and customers. What they let through is still checked against the shop's records. */

const values = <T extends readonly { value: string }[]>(list: T) => list.map((o) => o.value) as [T[number]["value"], ...T[number]["value"][]];
export const requestKey = z.string().min(8).max(80);
const optionalId = z.union([objectIdString, z.literal("")]).default("");
const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`).default("");
const paise = z.number().int().min(0).max(1_000_000_000_00);

const rupees = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const p = rupeesToPaise(v);
  if (p === null) {
    ctx.addIssue({ code: "custom", message: "Enter an amount in rupees, like 1299 or 1299.50." });
    return z.NEVER;
  }
  return p;
});

const discount = z
  .object({ kind: z.enum(["percent", "amount"]), value: paise })
  .refine((d) => d.kind === "amount" || d.value <= 10_000, "A discount cannot be more than 100%.")
  .default({ kind: "percent", value: 0 });

export const cartSchema = z.object({
  lines: z
    .array(z.object({ variantId: objectIdString, quantity: z.number().int("Quantities must be whole numbers.").min(1, "Enter at least one pair.").max(MAX_LINE_QUANTITY, `At most ${MAX_LINE_QUANTITY} pairs on a line.`), unitPricePaise: paise.nullable().default(null), discount }))
    .min(1, "Add at least one product to the bill.")
    .max(MAX_BILL_LINES, `A bill can have up to ${MAX_BILL_LINES} lines.`)
    .refine((l) => new Set(l.map((x) => x.variantId)).size === l.length, "The same size and colour is on the bill twice."),
  billDiscount: discount,
  customerId: optionalId,
  placeOfSupply: z.union([z.enum(INDIAN_STATES), z.literal("")]).default(""),
  notes: text(300),
});

const payment = z.object({ method: z.enum(values(PAY_METHODS)), amount: rupees, received: z.union([z.literal("").transform(() => null), rupees]).nullable().default(null), reference: text(60) });
const payments = z.array(payment).max(6, "Split a bill over at most 6 payments.").default([]);

export const completeSaleSchema = z.object({
  requestKey,
  branchId: objectIdString,
  heldBillId: optionalId,
  cart: cartSchema,
  payments,
  /** The cashier has seen the UPI, card or bank payment arrive. */
  confirmed: z.boolean().default(false),
  /** Compared with the server's own total, never used as it. */
  expectedTotalPaise: paise,
});

export const holdSchema = z.object({ requestKey, id: optionalId, branchId: objectIdString, label: text(40), cart: cartSchema, requestApproval: z.boolean().default(false) });
export const decideSchema = z.object({ id: objectIdString, approve: z.boolean() });

const returnLine = (conditions: typeof GOODS_CONDITIONS) => z.object({ line: z.number().int().min(0), quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY), reason: z.enum(values(RETURN_REASONS), "Choose why it came back."), condition: z.enum(values(conditions), "Choose the condition of the goods.") });
const returnLines = z
  .array(returnLine(GOODS_CONDITIONS))
  .min(1, "Choose at least one pair to return.")
  .max(MAX_BILL_LINES)
  .refine((l) => new Set(l.map((x) => x.line)).size === l.length, "A line is listed twice.");

const refund = z.object({ method: z.enum(values(PAY_METHODS)), reference: text(60) }).default({ method: "cash", reference: "" });

export const returnSchema = z.object({ requestKey, saleId: objectIdString, branchId: objectIdString, lines: returnLines, refund, notes: text(300) });

export const exchangeQuoteSchema = z.object({
  saleId: objectIdString,
  branchId: objectIdString,
  lines: returnLines,
  replacements: z
    .array(z.object({ variantId: objectIdString, quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY) }))
    .min(1, "Choose what the customer takes instead.")
    .max(MAX_BILL_LINES)
    .refine((l) => new Set(l.map((x) => x.variantId)).size === l.length, "The same size and colour is chosen twice."),
});
export const exchangeSchema = exchangeQuoteSchema.extend({ requestKey, refund, payments, confirmed: z.boolean().default(false), expectedDifferencePaise: z.number().int(), notes: text(300) });

export const cancelSaleSchema = z.object({
  requestKey,
  saleId: objectIdString,
  reason: z.string().trim().min(3, "Say why the bill is being cancelled.").max(200),
  conditions: z.array(z.enum(values(CANCEL_CONDITIONS), "Choose where each pair is now.")).min(1).max(MAX_BILL_LINES),
});

export const customerSchema = z.object({
  name: z.string().trim().min(2, "Enter the customer's name.").max(80, "Use at most 80 characters."),
  mobile: z
    .string()
    .trim()
    .transform(mobileKey)
    .refine((v) => /^[6-9]\d{9}$/.test(v), "Enter a 10-digit mobile number."),
  email: z.union([z.string().trim().max(254).pipe(z.email("Enter a valid email address.")), z.literal("")]).default(""),
  address: text(300),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "A GSTIN has 15 characters, like 33ABCDE1234F1Z5.")
    .default(""),
  notes: text(500),
});

const percent = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const t = String(v).replace(/[%\s]/g, "") || "0";
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t) || Number(t) > 100) {
    ctx.addIssue({ code: "custom", message: "Enter a percentage from 0 to 100." });
    return z.NEVER;
  }
  return Math.round(Number(t) * 100);
});
export const billingSettingsSchema = z.object({
  taxMode: z.enum(["inclusive", "exclusive"]),
  roundOff: z.boolean(),
  managerDiscountBp: percent,
  staffDiscountBp: percent,
  managerPriceChange: z.boolean(),
  staffReturns: z.boolean(),
});

export type CartInput = z.output<typeof cartSchema>;
export type CompleteSaleInput = z.output<typeof completeSaleSchema>;
export type PaymentInput = z.output<typeof payment>;
export type HoldInput = z.output<typeof holdSchema>;
export type ReturnInput = z.output<typeof returnSchema>;
export type ExchangeQuoteInput = z.output<typeof exchangeQuoteSchema>;
export type ExchangeInput = z.output<typeof exchangeSchema>;
export type CancelSaleInput = z.output<typeof cancelSaleSchema>;
export type CustomerInput = z.output<typeof customerSchema>;
