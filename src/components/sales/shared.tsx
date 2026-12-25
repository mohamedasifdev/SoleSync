import { ArrowLeftRight, Ban, CheckCircle2, CircleDashed, Clock3, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { payLabel, type ReturnKind, type SaleStatus } from "@/lib/sales/constants";
import type { SaleView } from "@/lib/sales/queries";

/** Server-rendered pieces shared by the billing, sales, returns and customer pages. */

const PILLS = {
  completed: ["bg-mint-50 text-forest-800 ring-mint-200", "Completed", CheckCircle2],
  part_returned: ["bg-warning-soft text-warning ring-warning/30", "Partly returned", CircleDashed],
  returned: ["bg-white text-ink-soft ring-line", "Fully returned", Undo2],
  cancelled: ["bg-critical-soft text-critical ring-critical/25", "Cancelled", Ban],
  return: ["bg-white text-ink-soft ring-line", "Return", Undo2],
  exchange: ["bg-mint-50 text-forest-800 ring-mint-200", "Exchange", ArrowLeftRight],
  cancellation: ["bg-critical-soft text-critical ring-critical/25", "Bill cancelled", Ban],
  requested: ["bg-warning-soft text-warning ring-warning/30", "Waiting for approval", Clock3],
  approved: ["bg-mint-50 text-forest-800 ring-mint-200", "Discount approved", CheckCircle2],
  declined: ["bg-critical-soft text-critical ring-critical/25", "Discount declined", Ban],
} as const;

/** A status as a word and an icon, never colour alone. */
export function SalePill({ kind }: { kind: SaleStatus | ReturnKind | "requested" | "approved" | "declined" }) {
  const [tone, text, Icon] = PILLS[kind];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1", tone)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {text}
    </span>
  );
}

export const methodsText = (payments: { method: string }[]) => (payments.length ? [...new Set(payments.map((p) => payLabel(p.method)))].join(" + ") : "Nothing due");

export function when(iso: string, timeZone: string) {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone });
}

/** A bill's amounts, in the order they are worked out. */
export function BillTotals({ sale }: { sale: Pick<SaleView, "totals" | "taxMode"> }) {
  const t = sale.totals;
  const rows: [string, string][] = [
    [`Goods (${t.quantity} ${t.quantity === 1 ? "pair" : "pairs"})`, formatPaise(t.grossPaise)],
    ...(t.discountPaise ? ([["Line discounts", `− ${formatPaise(t.discountPaise)}`]] as [string, string][]) : []),
    ...(t.billDiscountPaise ? ([["Bill discount", `− ${formatPaise(t.billDiscountPaise)}`]] as [string, string][]) : []),
    ...(t.cgstPaise + t.sgstPaise + t.igstPaise
      ? ([["Taxable value", formatPaise(t.taxablePaise)], ...(t.igstPaise ? [["IGST", formatPaise(t.igstPaise)]] : [["CGST", formatPaise(t.cgstPaise)], ["SGST", formatPaise(t.sgstPaise)]])] as [string, string][])
      : []),
    ...(t.roundOffPaise ? ([["Round off", `${t.roundOffPaise > 0 ? "+" : "−"} ${formatPaise(Math.abs(t.roundOffPaise))}`]] as [string, string][]) : []),
  ];
  return (
    <dl className="ms-auto w-full max-w-sm text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-1">
          <dt className="text-muted">{label}</dt>
          <dd className="font-medium text-ink tabular-nums">{value}</dd>
        </div>
      ))}
      <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-line pt-2">
        <dt className="text-base font-bold text-ink">Total</dt>
        <dd className="text-xl font-bold text-ink tabular-nums">{formatPaise(t.totalPaise)}</dd>
      </div>
    </dl>
  );
}

export function billingTabs(slug: string, held: number, owner: boolean) {
  const base = `/w/${slug}/billing`;
  return [
    { key: "counter", label: "New bill", href: base },
    { key: "held", label: held ? `Held bills (${held})` : "Held bills", href: `${base}/held` },
    ...(owner ? [{ key: "settings", label: "Billing settings", href: `${base}/settings` }, { key: "receipts", label: "Invoices and receipts", href: `${base}/receipts` }] : []),
  ];
}
