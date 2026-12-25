import { AlertTriangle, Ban, CheckCircle2, CircleDashed, Clock3, FileEdit } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { formatDate } from "@/lib/purchases/constants";
import type { ShopHeader } from "@/lib/purchases/queries";

/** Server-rendered pieces shared by the supplier and purchase pages. */

export const money = (paise: number | null | undefined) => formatPaise(paise);

const TONES = {
  neutral: "bg-white text-muted ring-line",
  good: "bg-mint-50 text-forest-800 ring-mint-200",
  solid: "bg-forest-900 text-white ring-forest-900",
  warn: "bg-warning-soft text-warning ring-warning/30",
  bad: "bg-critical-soft text-critical ring-critical/25",
};

const PILLS = {
  draft: ["neutral", "Draft", FileEdit],
  ordered: ["warn", "Ordered", Clock3],
  partial: ["warn", "Partially received", CircleDashed],
  received: ["good", "Fully received", CheckCircle2],
  cancelled: ["bad", "Cancelled", Ban],
  posted: ["good", "Posted", CheckCircle2],
  reversed: ["bad", "Reversed", Ban],
  void: ["bad", "Reversed", Ban],
  unpaid: ["warn", "Unpaid", Clock3],
  part_paid: ["warn", "Part paid", CircleDashed],
  paid: ["good", "Paid", CheckCircle2],
  overdue: ["bad", "Overdue", AlertTriangle],
  active: ["good", "Active", CheckCircle2],
  inactive: ["warn", "Inactive", CircleDashed],
  archived: ["neutral", "Archived", Ban],
} as const;
export type PillKind = keyof typeof PILLS;

/** A status as a word and an icon, never colour alone. */
export function Pill({ kind, label }: { kind: PillKind; label?: string }) {
  const [tone, text, Icon] = PILLS[kind];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1", TONES[tone])}>
      <Icon className="size-3.5" aria-hidden="true" />
      {label ?? text}
    </span>
  );
}

export function invoicePill(i: { status: string; paymentStatus: string; dueDate: string; outstandingPaise: number }, today: string): PillKind {
  if (i.status === "cancelled") return "cancelled";
  if (i.outstandingPaise > 0 && i.dueDate < today) return "overdue";
  return i.paymentStatus === "partial" ? "part_paid" : i.paymentStatus === "paid" ? "paid" : "unpaid";
}

export function purchaseTabs(slug: string, finance: boolean) {
  const base = `/w/${slug}/purchases`;
  return [
    { key: "overview", label: "Overview", href: base },
    { key: "orders", label: "Orders", href: `${base}/orders` },
    { key: "receipts", label: "Goods received", href: `${base}/receipts` },
    ...(finance
      ? [
          { key: "invoices", label: "Invoices", href: `${base}/invoices` },
          { key: "payments", label: "Payments", href: `${base}/payments` },
          { key: "returns", label: "Returns", href: `${base}/returns` },
        ]
      : []),
  ];
}

/** A titled card. */
export function Card({ title, action, children, className, flush }: { title?: string; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cn("card min-w-0 overflow-hidden print:rounded-none print:shadow-none", className)}>
      {title && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-3 sm:px-6">
          <h2 className="text-base font-bold text-ink">{title}</h2>
          {action}
        </div>
      )}
      <div className={cn(flush ? title && "border-t border-line" : cn("px-5 pb-5 sm:px-6", !title && "pt-5"))}>{children}</div>
    </section>
  );
}

/** Label and value pairs. */
export function Facts({ items, columns = 3 }: { items: [string, ReactNode][]; columns?: 2 | 3 | 4 }) {
  return (
    <dl className={cn("grid grid-cols-2 gap-x-6 gap-y-4", { 2: "", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4" }[columns])}>
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="mt-0.5 text-sm font-semibold break-words whitespace-pre-line text-ink">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Headline figures in one ruled strip. */
export function Figures({ items }: { items: { label: string; value: string; note?: string; tone?: "bad" }[] }) {
  return (
    <dl className="card flex flex-wrap overflow-hidden">
      {items.map((m) => (
        <div key={m.label} className="-ms-px -mt-px min-w-0 grow basis-1/2 border-s border-t border-line px-5 py-4 sm:basis-1/3 sm:px-6 lg:basis-0">
          <dt className="min-h-10 text-sm text-muted">{m.label}</dt>
          <dd className={cn("mt-1 text-xl font-bold break-words tabular-nums sm:text-2xl", m.tone === "bad" ? "text-critical" : "text-ink")}>{m.value}</dd>
          {m.note && <dd className="text-xs text-muted">{m.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export type Column<T> = { head: string; cell: (row: T) => ReactNode; align?: "right"; /** Shown as the heading of the row on a phone. */ primary?: boolean };

/** A table on wider screens and a list of labelled rows on phones, from one column definition. */
export function DataTable<T>({ rows, columns, rowKey, caption, empty }: { rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; caption: string; empty?: ReactNode }) {
  if (rows.length === 0) return <div className="px-5 py-8 text-center text-sm text-muted sm:px-6">{empty ?? "Nothing here yet."}</div>;
  return (
    <>
      <ul className="divide-y divide-line md:hidden print:hidden">
        {rows.map((r) => (
          <li key={rowKey(r)} className="px-5 py-3 text-sm sm:px-6">
            {columns.filter((c) => c.primary).map((c) => (
              <div key={c.head} className="font-semibold text-ink">
                {c.cell(r)}
              </div>
            ))}
            <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              {columns
                .filter((c) => !c.primary)
                .map((c) => (
                  <div key={c.head} className="contents">
                    <dt className="text-muted">{c.head}</dt>
                    <dd className="text-end text-ink-soft tabular-nums">{c.cell(r)}</dd>
                  </div>
                ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto md:block print:block print:overflow-visible">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              {columns.map((c) => (
                <th key={c.head} scope="col" className={cn("px-3 py-2.5 font-medium first:ps-5 last:pe-5 sm:first:ps-6 sm:last:pe-6", c.align === "right" && "text-right")}>
                  {c.head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} className="border-b border-line/70 align-top last:border-0">
                {columns.map((c) => (
                  <td key={c.head} className={cn("px-3 py-2.5 text-ink-soft first:ps-5 last:pe-5 sm:first:ps-6 sm:last:pe-6", c.align === "right" && "text-right tabular-nums", c.primary && "font-semibold text-ink")}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function DocLink({ href, children, sub }: { href: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <>
      <Link href={href} className="font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
        {children}
      </Link>
      {sub && <span className="block text-xs font-normal text-muted">{sub}</span>}
    </>
  );
}

export function ItemName({ item }: { item: { productName: string; articleNumber: string; colour: string; size: string; sku: string } }) {
  return (
    <>
      <span className="font-semibold text-ink">{item.productName}</span>
      <span className="block text-xs font-normal text-muted">
        {item.articleNumber}, {item.colour}, size {item.size}
      </span>
    </>
  );
}

/** Heading that appears only on paper: whose document this is. */
export function PrintHeader({ shop, title, number, date }: { shop: ShopHeader; title: string; number: string; date?: string }) {
  return (
    <div className="mb-4 hidden justify-between gap-6 border-b border-ink pb-3 print:flex">
      <div>
        <p className="text-lg font-bold">{shop.name}</p>
        <p className="max-w-sm text-xs">{shop.address}</p>
        <p className="text-xs">{[shop.phone && `Phone ${shop.phone}`, shop.gstin && `GSTIN ${shop.gstin}`].filter(Boolean).join("   ")}</p>
      </div>
      <div className="text-right">
        <p className="text-lg font-bold">{title}</p>
        <p className="text-sm font-semibold">{number}</p>
        {date && <p className="text-xs">{formatDate(date)}</p>}
      </div>
    </div>
  );
}

/** Totals of a priced document, in the order they are calculated. */
export function TotalsList({ totals, extra }: { totals: { quantity: number; grossPaise: number; discountPaise: number; invoiceDiscountPaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; chargesPaise: number; roundOffPaise: number; totalPaise: number }; extra?: [string, string, boolean?][] }) {
  const rows: [string, string, boolean?][] = [
    [`Goods (${totals.quantity} ${totals.quantity === 1 ? "pair" : "pairs"})`, money(totals.grossPaise)],
    ...(totals.discountPaise ? ([["Line discounts", `− ${money(totals.discountPaise)}`]] as [string, string][]) : []),
    ...(totals.invoiceDiscountPaise ? ([["Invoice discount", `− ${money(totals.invoiceDiscountPaise)}`]] as [string, string][]) : []),
    ["Taxable value", money(totals.taxablePaise)],
    ...(totals.chargesPaise ? ([["Freight and charges", money(totals.chargesPaise)]] as [string, string][]) : []),
    ...(totals.cgstPaise || totals.sgstPaise ? ([["CGST", money(totals.cgstPaise)], ["SGST", money(totals.sgstPaise)]] as [string, string][]) : []),
    ...(totals.igstPaise ? ([["IGST", money(totals.igstPaise)]] as [string, string][]) : []),
    ...(totals.roundOffPaise ? ([["Round off", `${totals.roundOffPaise > 0 ? "+ " : "− "}${money(Math.abs(totals.roundOffPaise))}`]] as [string, string][]) : []),
    ["Total", money(totals.totalPaise), true],
    ...(extra ?? []),
  ];
  return (
    <dl className="ms-auto w-full max-w-sm text-sm">
      {rows.map(([label, value, strong]) => (
        <div key={label} className={cn("flex items-baseline justify-between gap-4 py-1", strong && "mt-1 border-t border-line pt-2 text-base font-bold text-ink")}>
          <dt className={strong ? undefined : "text-muted"}>{label}</dt>
          <dd className="font-semibold text-ink tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
