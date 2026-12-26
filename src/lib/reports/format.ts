import { countFormat, formatPaise } from "@/lib/inventory/constants";
import { formatDate } from "@/lib/purchases/constants";
import type { Cell, CellType } from "./types";

const decimal = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

/** A report value as people read it. Unknown is a dash, never a zero. */
export function show(value: Cell | undefined, type: CellType): string {
  if (value === null || value === undefined || value === "") return "–";
  if (typeof value === "string") return type === "date" ? formatDate(value) : value;
  if (type === "money") return formatPaise(value).replace("-", "−");
  if (type === "pct") return `${decimal.format(value)}%`.replace("-", "−");
  return (type === "decimal" ? decimal : countFormat).format(value).replace("-", "−");
}
export const isNumber = (t: CellType) => t === "money" || t === "int" || t === "decimal" || t === "pct";

/** Short figures for chart axes: ₹1.2L, 340. */
export function short(value: number, type: "money" | "int" | "pct") {
  const n = type === "money" ? value / 100 : value;
  const text = new Intl.NumberFormat("en-IN", { notation: Math.abs(n) >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Math.abs(n));
  return `${n < 0 ? "−" : ""}${type === "money" ? "₹" : ""}${text}${type === "pct" ? "%" : ""}`;
}

/** "12% more", as a signed percentage; null when there is nothing to compare with. */
export function change(value: number | null, previous: number | null | undefined) {
  if (value === null || previous === null || previous === undefined || previous === 0) return null;
  return Math.round(((value - previous) / Math.abs(previous)) * 1000) / 10;
}
