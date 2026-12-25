import type { Metadata } from "next";
import { BarChart3, ReceiptText } from "lucide-react";
import Link from "next/link";
import { FilterForm } from "@/components/inventory/FilterForm";
import { Empty, PageHeader, Pagination } from "@/components/inventory/layout";
import { Card, DataTable, DocLink } from "@/components/purchases/shared";
import { Shell, pageHref } from "@/components/purchases/Shell";
import { ReceiptDialog } from "@/components/receipts/ReceiptDialog";
import { SalePill, methodsText, when } from "@/components/sales/shared";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { receiptDefaults } from "@/lib/receipts/documents";
import { PAY_METHODS, SALE_STATUSES } from "@/lib/sales/constants";
import { cashierOptions, listSales, type SaleRow } from "@/lib/sales/queries";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Sales", robots: { index: false } };

export default function SalesPage(props: PageProps<"/w/[slug]/sales">) {
  return (
    <Shell>
      <Sales {...props} />
    </Shell>
  );
}

const SORTS = [
  { value: "", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "highest", label: "Highest amount" },
  { value: "lowest", label: "Lowest amount" },
];

async function Sales({ params, searchParams }: PageProps<"/w/[slug]/sales">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "sales.view");
  const sp = await searchParams;
  const all = can(ctx, "sales.all");
  const query = { q: first(sp.q), from: first(sp.from), to: first(sp.to), branch: first(sp.branch), cashier: first(sp.cashier), method: first(sp.method), status: first(sp.status), sort: first(sp.sort) };
  const [receipt, list, cashiers, timeZone] = await Promise.all([receiptDefaults(ctx), listSales(ctx, { ...query, page: Number(first(sp.page)) }), cashierOptions(ctx), shopTimeZone(ctx)]);
  const base = `/w/${ctx.shop.slug}/sales`;
  const filtered = Object.values(query).some(Boolean);
  const manyBranches = ctx.branches.length > 1;
  const select = (name: keyof typeof query, label: string, options: readonly { value: string; label: string }[]) => (
    <select name={name} defaultValue={query[name] ?? ""} aria-label={label} className={cn(inputClass, "h-10 min-w-0 pe-8")}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  return (
    <>
      <PageHeader
        title="Sales"
        description={all ? "Every bill at your branches." : "Bills you have made."}
        actions={
          <>
            {all && (
              <Link href={`${base}/summary`} className={secondarySmall}>
                <BarChart3 className="size-4" aria-hidden="true" />
                Daily summary
              </Link>
            )}
            <Link href={`/w/${ctx.shop.slug}/billing`} className={primarySmall}>
              New bill
            </Link>
          </>
        }
      />
      <FilterForm action={base} className="mt-5 grid grid-cols-2 items-end gap-2 md:grid-cols-4 xl:grid-cols-6">
        <input type="search" name="q" defaultValue={query.q} placeholder="Bill number, customer or mobile" aria-label="Search by bill number, customer or mobile" className={cn(inputClass, "col-span-2 h-10 min-w-0 xl:col-span-4")} />
        <label className="min-w-0 text-xs text-muted">
          From
          <input type="date" name="from" defaultValue={query.from} className={cn(inputClass, "mt-0.5 h-10")} />
        </label>
        <label className="min-w-0 text-xs text-muted">
          To
          <input type="date" name="to" defaultValue={query.to} className={cn(inputClass, "mt-0.5 h-10")} />
        </label>
        {manyBranches && select("branch", "Branch", [{ value: "", label: "All branches" }, ...ctx.branches.map((b) => ({ value: b.id, label: b.name }))])}
        {all && select("cashier", "Cashier", [{ value: "", label: "All cashiers" }, ...cashiers])}
        {select("method", "Payment method", [{ value: "", label: "Any payment" }, ...PAY_METHODS, { value: "exchange", label: "Exchange value" }])}
        {select("status", "Status", [{ value: "", label: "Any status" }, ...SALE_STATUSES])}
        {select("sort", "Order", SORTS)}
        <div className="flex gap-2">
          <button type="submit" className={cn(secondarySmall, "h-10")}>
            Search
          </button>
          {filtered && (
            <Link href={base} className="inline-flex h-10 items-center px-2 text-sm font-semibold text-forest-800 hover:underline">
              Clear
            </Link>
          )}
        </div>
      </FilterForm>
      <div className="mt-4 grid grid-cols-1 gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<ReceiptText className="size-5" aria-hidden="true" />} title={filtered ? "No bill matches" : "No bills yet"}>
              {filtered ? "Try a different search or date range." : "Completed bills are listed here."}
            </Empty>
          ) : (
            <DataTable<SaleRow>
              caption="Bills"
              rows={list.rows}
              rowKey={(s) => s._id}
              columns={[
                { head: "Bill", primary: true, cell: (s) => <DocLink href={`${base}/${s._id}`} sub={s.exchangeOf ? `Exchange of ${s.exchangeOf.saleNumber}` : undefined}>{s.number}</DocLink> },
                { head: "Date", cell: (s) => when(s.createdAt, timeZone) },
                { head: "Customer", cell: (s) => s.customer?.name ?? "Walk-in" },
                ...(manyBranches ? [{ head: "Branch", cell: (s: SaleRow) => s.branchName }] : []),
                ...(all ? [{ head: "Cashier", cell: (s: SaleRow) => s.cashierName }] : []),
                { head: "Pairs", align: "right" as const, cell: (s) => s.totals.quantity },
                { head: "Paid by", cell: (s) => methodsText(s.payments) },
                { head: "Total", align: "right" as const, cell: (s) => <span className="font-semibold text-ink">{formatPaise(s.totals.totalPaise)}</span> },
                { head: "Status", cell: (s) => <SalePill kind={s.status} /> },
                { head: "Print or share", cell: (s) => <ReceiptDialog compact target={{ slug: ctx.shop.slug, kind: "sale", id: s._id }} number={s.number} defaults={receipt} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["bill", "bills"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
