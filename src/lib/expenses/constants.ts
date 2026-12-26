/** Expenses: option lists and labels. Pure data, safe on the client. */

export const EXPENSE_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank", label: "Bank transfer" },
] as const;
export type ExpenseMethod = (typeof EXPENSE_METHODS)[number]["value"];

export const EXPENSE_KINDS = [
  { value: "operating", label: "Running cost", help: "Rent, bills, salaries: taken off when operating profit is worked out." },
  { value: "capital", label: "Lasting purchase", help: "Furniture, computers, fittings: listed separately and kept out of operating profit." },
] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number]["value"];

export const EXPENSE_STATUSES = [
  { value: "pending", label: "Waiting for approval" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Not approved" },
  { value: "cancelled", label: "Cancelled" },
] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number]["value"];

/** Added the first time a shop opens Expenses. The shop can rename, archive and add to them. */
export const STARTER_CATEGORIES: { name: string; kind?: ExpenseKind; restricted?: boolean }[] = [
  { name: "Shop rent" },
  { name: "Electricity" },
  { name: "Employee salary", restricted: true },
  { name: "Internet" },
  { name: "Transportation" },
  { name: "Packaging" },
  { name: "Maintenance" },
  { name: "Marketing" },
  { name: "Cleaning" },
  { name: "Office supplies" },
  { name: "Miscellaneous" },
  { name: "Furniture and equipment", kind: "capital" },
];

export const MAX_EXPENSE_PAISE = 1_000_000_000_00;
export const MAX_RECEIPTS = 5;
export const RECEIPT_MAX_BYTES = 2.5 * 1024 * 1024;
export const RECEIPT_ACCEPT = "image/png,image/jpeg,image/webp,application/pdf";
/** Older expenses are allowed for a first set-up, but not typing mistakes in the year. */
export const EARLIEST_EXPENSE = "2015-04-01";
