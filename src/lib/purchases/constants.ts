/** Purchases and suppliers: option lists and labels. Pure data, safe on the client. */

export const ORDER_STATUSES = [
  { value: "draft", label: "Draft" },
  { value: "ordered", label: "Ordered" },
  { value: "partial", label: "Partially received" },
  { value: "received", label: "Fully received" },
  { value: "cancelled", label: "Cancelled" },
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number]["value"];

export const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank", label: "Bank transfer" },
  { value: "card", label: "Card" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other" },
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

/** Credit days; the value is stored, and the due date follows from it. */
export const PAYMENT_TERMS = [
  { value: 0, label: "Due on receipt" },
  { value: 7, label: "7 days" },
  { value: 15, label: "15 days" },
  { value: 30, label: "30 days" },
  { value: 45, label: "45 days" },
  { value: 60, label: "60 days" },
  { value: 90, label: "90 days" },
] as const;

export const RETURN_CONDITIONS = [
  { value: "damaged", label: "Damaged" },
  { value: "defective", label: "Defective" },
  { value: "incorrect", label: "Wrong item sent" },
  { value: "excess", label: "Excess quantity" },
  { value: "other", label: "Other" },
] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number]["value"];

export const TAX_MODES = [
  { value: "exclusive", label: "Costs exclude GST" },
  { value: "inclusive", label: "Costs include GST" },
] as const;
export type TaxMode = (typeof TAX_MODES)[number]["value"];

export const SUPPLY_TYPES = [
  { value: "intra", label: "Same state (CGST + SGST)" },
  { value: "inter", label: "Other state (IGST)" },
  { value: "none", label: "No GST (unregistered supplier)" },
] as const;
export type SupplyType = (typeof SUPPLY_TYPES)[number]["value"];

export const LEDGER_TYPES = {
  opening: "Opening balance",
  invoice: "Purchase invoice",
  payment: "Payment",
  return: "Purchase return",
  refund: "Refund received",
  credit_note: "Credit note",
  adjustment: "Balance adjustment",
  invoice_cancel: "Invoice cancelled",
  payment_void: "Payment reversed",
  return_reversal: "Return reversed",
} as const;
export type LedgerType = keyof typeof LEDGER_TYPES;

export const labelOf = (list: readonly { value: string | number; label: string }[], value: string | number) => list.find((o) => o.value === value)?.label ?? String(value);

/** The first two digits of a GSTIN are the state, which decides CGST + SGST or IGST. */
export function supplyTypeFor(shopGstin: string, supplierGstin: string): SupplyType {
  if (!supplierGstin) return "none";
  return shopGstin && shopGstin.slice(0, 2) !== supplierGstin.slice(0, 2) ? "inter" : "intra";
}

/** Largest unit cost accepted: ₹10,00,000 per pair. */
export const MAX_UNIT_COST = 100_000_000;
/** Largest document total accepted, in paise. Keeps every sum an exact integer. */
export const MAX_DOCUMENT_TOTAL = 10_000_000_000_00;
export const MAX_LINES = 500;

/** "12 Mar 2026" for a YYYY-MM-DD business date. */
export function formatDate(date: string | null | undefined) {
  if (!date) return "—";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today in a time zone, as YYYY-MM-DD. */
export const todayIn = (timeZone: string, at = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
