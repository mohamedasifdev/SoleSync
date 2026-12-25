/** Billing, sales and returns: option lists, labels and settings. Pure data, safe on the client. */

/** How a customer pays, or is refunded. */
export const PAY_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "debit_card", label: "Debit card" },
  { value: "credit_card", label: "Credit card" },
  { value: "bank", label: "Bank transfer" },
  { value: "other", label: "Other" },
] as const;
export type PayMethod = (typeof PAY_METHODS)[number]["value"];
/** "exchange" is written by an exchange only: the value of the goods given back. It is not money received. */
export const EXCHANGE_CREDIT = "exchange";
export const payLabel = (m: string) => (m === EXCHANGE_CREDIT ? "Exchange value" : (PAY_METHODS.find((p) => p.value === m)?.label ?? m));

export const RETURN_REASONS = [
  { value: "size", label: "Incorrect size" },
  { value: "colour", label: "Incorrect colour" },
  { value: "defective", label: "Defective product" },
  { value: "damaged", label: "Damaged product" },
  { value: "preference", label: "Customer preference" },
  { value: "other", label: "Other" },
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number]["value"];

/** What came back. Only "resellable" goes back into stock. */
export const GOODS_CONDITIONS = [
  { value: "resellable", label: "Resellable" },
  { value: "damaged", label: "Damaged" },
  { value: "defective", label: "Defective" },
  { value: "non_resellable", label: "Non-resellable" },
] as const;
/** A bill can also be cancelled without the goods coming back (never handed over, or lost). */
export const CANCEL_CONDITIONS = [...GOODS_CONDITIONS, { value: "not_returned", label: "Not returned" }] as const;
export type GoodsCondition = (typeof CANCEL_CONDITIONS)[number]["value"];

export const SALE_STATUSES = [
  { value: "completed", label: "Completed" },
  { value: "part_returned", label: "Partly returned" },
  { value: "returned", label: "Fully returned" },
  { value: "cancelled", label: "Cancelled" },
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number]["value"];

export const RETURN_KINDS = [
  { value: "return", label: "Return" },
  { value: "exchange", label: "Exchange" },
  { value: "cancellation", label: "Bill cancelled" },
] as const;
export type ReturnKind = (typeof RETURN_KINDS)[number]["value"];

/** Follows from the shop's GST registration; decides what Phase 8.1 may print at the top of the bill. */
export type DocumentType = "tax_invoice" | "bill_of_supply" | "bill";
export const DOCUMENT_LABELS: Record<DocumentType, string> = { tax_invoice: "Tax invoice", bill_of_supply: "Bill of supply", bill: "Bill" };

/** CGST + SGST within the shop's state, IGST when the goods are supplied to another state, none when the shop may not charge GST. */
export function supplyTypeOf(chargesGst: boolean, state: string, placeOfSupply: string): "intra" | "inter" | "none" {
  if (!chargesGst) return "none";
  return placeOfSupply && state && placeOfSupply !== state ? "inter" : "intra";
}

export const labelIn = (list: readonly { value: string; label: string }[], value: string) => list.find((o) => o.value === value)?.label ?? value;

// ---------------------------------------------------------------------------
// Billing settings (owner only)
// ---------------------------------------------------------------------------

export type BillingSettings = {
  /** Whether product selling prices already include GST. MRP always does. */
  taxMode: "inclusive" | "exclusive";
  /** Round the bill to the nearest rupee. */
  roundOff: boolean;
  /** Largest discount each role may give, in basis points of the selling price. Owners have no limit. */
  managerDiscountBp: number;
  staffDiscountBp: number;
  managerPriceChange: boolean;
  /** Cashiers may take returns and exchanges without a manager. */
  staffReturns: boolean;
};

/** Until the owner chooses otherwise, only owners discount, change prices, or let cashiers take returns. */
export const DEFAULT_BILLING: BillingSettings = {
  taxMode: "inclusive",
  roundOff: true,
  managerDiscountBp: 0,
  staffDiscountBp: 0,
  managerPriceChange: false,
  staffReturns: false,
};

export const MAX_BILL_LINES = 100;
export const MAX_LINE_QUANTITY = 999;
export const MAX_HELD_BILLS = 50;

/** The Indian financial year of a business date, as it appears in a bill number: 2026-12-25 is "2627". */
export function financialYear(date: string) {
  const [y, m] = date.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
}

/** GST limits an invoice number to 16 characters: INV/2627/00001. One series per shop and year. */
export const documentNumber = (series: "INV" | "CRN", fy: string, n: number) => `${series}/${fy}/${String(n).padStart(5, "0")}`;

/** Digits of an Indian mobile number without +91 or a leading 0. */
export const mobileKey = (input: string) => input.replace(/\D/g, "").replace(/^(?:0|91)(?=\d{10}$)/, "");
