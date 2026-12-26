import type { Metadata } from "next";
import { BarChart3, Plus, Wallet } from "lucide-react";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { ExpensePill, expenseTabs } from "@/components/expenses/shared";
import { FilterForm } from "@/components/inventory/FilterForm";
import { Empty, PageHeader, Pagination, SubNav } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Figures } from "@/components/purchases/shared";
import { Shell, pageHref } from "@/components/purchases/Shell";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { EXPENSE_METHODS, EXPENSE_STATUSES } from "@/lib/expenses/constants";
import { listExpenseCategories, listExpenses, mayApprove, mayViewExpenses, type ExpenseView } from "@/lib/expenses/expenses";
import { formatPaise } from "@/lib/inventory/constants";
import { formatDate } from "@/lib/purchases/constants";
import { shopToday } from "@/lib/purchases/common";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";
import { isDay, monthStart } from "@/lib/reports/period";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Expenses", robots: { index: false } };

export default function ExpensesPage(props: PageProps<"/w/[slug]/expenses">) {
  return (
    <Shell>
      <Expenses {...props} />
    </Shell>
  );
}

async function Expenses({ params, searchParams }: PageProps<"/w/[slug]/expenses">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug);
  if (!mayViewExpenses(ctx)) forbidden();
  const sp = await searchParams;
  const today = await shopToday(ctx);
  const day = (v: string | undefined, standard: string) => (v === undefined ? standard : isDay(v) ? v : "");
  // This month unless other dates are chosen; an emptied date means no limit.
  const query = { q: first(sp.q), from: day(first(sp.from), monthStart(today)), to: day(first(sp.to), today), category: first(sp.category), branch: first(sp.branch), method: first(sp.method), status: first(sp.status) };
  const [list, categories] = await Promise.all([listExpenses(ctx, { ...query, page: Number(first(sp.page)) }), listExpenseCategories(ctx, true)]);
  const base = `/w/${ctx.shop.slug}/expenses`;
  const all = roleSeesAllBranches(ctx.role);
  const filtered = Boolean(query.q || query.category || query.branch || query.method || query.status || first(sp.from) !== undefined || first(sp.to) !== undefined);
  const select = (name: "category" | "branch" | "method" | "status", label: string, options: readonly { value: string; label: string }[]) => (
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
        title="Expenses"
        description="What the shop spends to run. Stock you buy and payments to suppliers belong under Purchases."
        actions={
          <>
            {can(ctx, "expenses.view") && (
              <Link href={`/w/${ctx.shop.slug}/reports/expenses`} className={secondarySmall}>
                <BarChart3 className="size-4" aria-hidden="true" />
                Summary
              </Link>
            )}
            {can(ctx, "expenses.manage") && (
              <Link href={`${base}/new`} className={primarySmall}>
                <Plus className="size-4" aria-hidden="true" />
                Record expense
              </Link>
            )}
          </>
        }
      />
      {mayApprove(ctx) && <SubNav items={expenseTabs(ctx.shop.slug, true)} current="list" label="Expenses" />}
      <FilterForm action={base} className="mt-5 grid grid-cols-2 items-end gap-2 md:grid-cols-4 xl:grid-cols-6">
        <input type="search" name="q" defaultValue={query.q} placeholder="Title, payee or number" aria-label="Search by title, payee or number" className={cn(inputClass, "col-span-2 h-10 min-w-0")} />
        <label className="min-w-0 text-xs text-muted">
          From
          <input key={query.from} type="date" name="from" defaultValue={query.from} className={cn(inputClass, "mt-0.5 h-10")} />
        </label>
        <label className="min-w-0 text-xs text-muted">
          To
          <input key={query.to} type="date" name="to" defaultValue={query.to} className={cn(inputClass, "mt-0.5 h-10")} />
        </label>
        {select("category", "Category", [{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c.id, label: c.name }))])}
        {(all || ctx.branches.length > 1) && select("branch", "Branch", [{ value: "", label: "All branches" }, ...(all ? [{ value: "shop", label: "Whole shop" }] : []), ...ctx.branches.map((b) => ({ value: b.id, label: b.name }))])}
        {select("method", "Paid by", [{ value: "", label: "Any payment" }, ...EXPENSE_METHODS])}
        {select("status", "Status", [{ value: "", label: "Any status" }, ...EXPENSE_STATUSES])}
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
        <Figures
          items={[
            { label: "Running costs", value: formatPaise(list.sums.operating.paise), note: "Approved, in this list" },
            { label: "Lasting purchases", value: formatPaise(list.sums.capital.paise), note: "Kept out of profit" },
            { label: "Waiting for approval", value: formatPaise(list.sums.pending.paise), note: `${list.sums.pending.n} ${list.sums.pending.n === 1 ? "expense" : "expenses"}` },
          ]}
        />
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<Wallet className="size-5" aria-hidden="true" />} title={filtered ? "No expense matches" : "No expenses this month"}>
              {filtered ? "Try other dates or filters." : "Record rent, bills and other costs so that reports can show your operating profit."}
            </Empty>
          ) : (
            <DataTable<ExpenseView>
              caption="Expenses"
              rows={list.rows}
              rowKey={(e) => e.id}
              columns={[
                { head: "Expense", primary: true, cell: (e) => <DocLink href={`${base}/${e.id}`} sub={<span className="whitespace-nowrap">{[e.number, e.payee].filter(Boolean).join(", ")}</span>}>{e.title}</DocLink> },
                { head: "Date", cell: (e) => <span className="whitespace-nowrap">{formatDate(e.date)}</span> },
                { head: "Category", cell: (e) => e.categoryName },
                { head: "Branch", cell: (e) => e.branchName },
                { head: "Paid by", cell: (e) => EXPENSE_METHODS.find((m) => m.value === e.method)?.label },
                { head: "Amount", align: "right", cell: (e) => <span className={cn("font-semibold", e.status === "cancelled" || e.status === "rejected" ? "text-muted line-through" : "text-ink")}>{formatPaise(e.amountPaise)}</span> },
                { head: "Status", cell: (e) => <ExpensePill status={e.status} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["expense", "expenses"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
