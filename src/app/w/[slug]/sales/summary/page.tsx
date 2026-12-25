import type { Metadata } from "next";
import Link from "next/link";
import { FilterForm } from "@/components/inventory/FilterForm";
import { PageHeader } from "@/components/inventory/layout";
import { Card, DataTable, Figures } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { DayChart } from "@/components/sales/DayChart";
import { MethodList, RankList, SalesStatement } from "@/components/sales/figures";
import { inputClass, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { addDays, formatDate, todayIn } from "@/lib/purchases/constants";
import { requireWorkspace } from "@/lib/rbac/context";
import { salesFigures } from "@/lib/sales/queries";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Daily summary", robots: { index: false } };

export default function SummaryPage(props: PageProps<"/w/[slug]/sales/summary">) {
  return (
    <Shell>
      <Summary {...props} />
    </Shell>
  );
}

const isDay = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));

async function Summary({ params, searchParams }: PageProps<"/w/[slug]/sales/summary">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "sales.all");
  const sp = await searchParams;
  const today = todayIn(await shopTimeZone(ctx));
  const asked = [first(sp.from), first(sp.to)].filter(isDay).sort();
  const to = asked.length ? asked.at(-1)! : today;
  const start = asked.length ? asked[0] : today;
  // Up to three months at a time; longer periods belong to reports.
  const from = start < addDays(to, -91) ? addDays(to, -91) : start;
  const branch = ctx.branches.find((b) => b.id === first(sp.branch));
  const f = await salesFigures(ctx, { from, to }, branch ? [branch.id] : ctx.branches.map((b) => b.id));
  const base = `/w/${ctx.shop.slug}/sales`;
  const quick = [
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: addDays(today, -1), to: addDays(today, -1) },
    { label: "Last 7 days", from: addDays(today, -6), to: today },
    { label: "This month", from: `${today.slice(0, 8)}01`, to: today },
  ];
  return (
    <>
      <PageHeader
        back={{ href: base, label: "Sales" }}
        title="Daily summary"
        description={`${from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`}, ${branch ? branch.name : ctx.branches.length > 1 ? "all your branches" : (ctx.branches[0]?.name ?? "")}`}
      />
      {from !== start && <p className="mt-3 text-sm text-ink-soft">Showing the last three months of that period, the most this page covers.</p>}
      <nav aria-label="Period" className="mt-5 flex flex-wrap gap-2">
        {quick.map((p) => {
          const on = p.from === from && p.to === to;
          return (
            <Link
              key={p.label}
              href={`${base}/summary?from=${p.from}&to=${p.to}${branch ? `&branch=${branch.id}` : ""}`}
              aria-current={on ? "true" : undefined}
              className={cn("inline-flex h-10 items-center rounded-full px-4 text-sm font-semibold", on ? "bg-forest-900 text-white" : "bg-white text-ink ring-1 ring-line hover:bg-mint-50")}
            >
              {p.label}
            </Link>
          );
        })}
      </nav>
      <FilterForm action={`${base}/summary`} className="mt-3 grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
        <label className="min-w-0 text-xs text-muted">
          From
          <input key={from} type="date" name="from" defaultValue={from} max={today} className={cn(inputClass, "mt-0.5 h-10")} />
        </label>
        <label className="min-w-0 text-xs text-muted">
          To
          <input key={to} type="date" name="to" defaultValue={to} max={today} className={cn(inputClass, "mt-0.5 h-10")} />
        </label>
        {ctx.branches.length > 1 && (
          <select name="branch" defaultValue={branch?.id ?? ""} aria-label="Branch" className={cn(inputClass, "h-10 min-w-0 pe-8 sm:max-w-52")}>
            <option value="">All branches</option>
            {ctx.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <button type="submit" className={cn(secondarySmall, "h-10 justify-self-start")}>
          Show
        </button>
      </FilterForm>
      <div className="mt-5 grid grid-cols-1 gap-5">
        <Figures
          items={[
            { label: "Net sales", value: formatPaise(f.netPaise) },
            { label: "Bills", value: String(f.bills), note: f.cancelled ? `${f.cancelled} more cancelled` : undefined },
            { label: "Average bill", value: formatPaise(f.averagePaise), note: "Before returns" },
            { label: "Pairs sold", value: String(f.pairsSold), note: f.pairsReturned ? `${f.pairsReturned} came back` : undefined },
          ]}
        />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card title="From gross sales to revenue">
            <SalesStatement f={f} />
          </Card>
          <div className="grid min-w-0 grid-cols-1 content-start gap-5">
            <Card title="Money by payment method">
              <MethodList methods={f.methods} />
            </Card>
            {from !== to && (
              <Card title="By day">
                <DayChart days={f.days} />
              </Card>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <Card title="Top products">
            <RankList rows={f.topProducts} />
          </Card>
          <Card title="Top sizes">
            <RankList rows={f.topSizes} sizes money={false} />
          </Card>
          <Card title="Top colours">
            <RankList rows={f.topColours} money={false} />
          </Card>
        </div>
        {!branch && ctx.branches.length > 1 && (
          <Card title="By branch" flush>
            <DataTable
              caption="Net sales by branch"
              rows={f.branches}
              rowKey={(b) => b.id}
              columns={[
                { head: "Branch", primary: true, cell: (b) => b.name },
                { head: "Bills", align: "right", cell: (b) => b.bills },
                { head: "Net sales", align: "right", cell: (b) => formatPaise(b.netPaise) },
              ]}
            />
          </Card>
        )}
        <p className="text-sm text-muted">Returns count on the day the goods came back, not the day of the original bill.</p>
      </div>
    </>
  );
}
