import type { Metadata } from "next";
import { RotateCcw, Search } from "lucide-react";
import Link from "next/link";
import { FilterForm } from "@/components/inventory/FilterForm";
import { Empty, PageHeader, Pagination } from "@/components/inventory/layout";
import { Card, DataTable, DocLink } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { SalePill, when } from "@/components/sales/shared";
import { inputClass, primarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { formatDate } from "@/lib/purchases/constants";
import { requireWorkspace } from "@/lib/rbac/context";
import { billingSetup, mayTakeReturns } from "@/lib/sales/common";
import { RETURN_KINDS } from "@/lib/sales/constants";
import { findBillsForReturn, listReturns } from "@/lib/sales/queries";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Returns", robots: { index: false } };

export default function ReturnsPage(props: PageProps<"/w/[slug]/returns">) {
  return (
    <Shell>
      <Returns {...props} />
    </Shell>
  );
}

async function Returns({ params, searchParams }: PageProps<"/w/[slug]/returns">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "returns.operate");
  const sp = await searchParams;
  const bill = first(sp.bill)?.trim() ?? "";
  const query = { q: first(sp.q), kind: first(sp.kind) };
  const { settings } = await billingSetup(ctx);
  const allowed = mayTakeReturns(ctx, settings);
  const [list, bills, timeZone] = await Promise.all([listReturns(ctx, { ...query, page: Number(first(sp.page)) }), bill ? findBillsForReturn(ctx, bill) : null, shopTimeZone(ctx)]);
  const base = `/w/${ctx.shop.slug}`;
  const filtered = Object.values(query).some(Boolean);
  return (
    <>
      <PageHeader title="Returns" description="Goods brought back, exchanges and cancelled bills." />
      {allowed ? (
        <section className="card mt-5 p-5 sm:p-6" aria-labelledby="find-title">
          <h2 id="find-title" className="text-base font-bold text-ink">
            Start a return or exchange
          </h2>
          <FilterForm action={`${base}/returns`} className="mt-3 flex flex-wrap gap-2">
            <div className="relative min-w-0 grow basis-60">
              <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input type="search" name="bill" defaultValue={bill} aria-label="Bill number or customer mobile number" placeholder="Bill number or mobile number" className={cn(inputClass, "h-12 ps-11")} />
            </div>
            <button type="submit" className={cn(primarySmall, "h-12 px-6")}>
              Find bill
            </button>
          </FilterForm>
          <p className="mt-2 text-sm text-muted">The last digits of the bill number are enough.</p>
          {bills && (
            <ul className="mt-3 divide-y divide-line" aria-label="Matching bills">
              {bills.length === 0 && <li className="py-3 text-sm text-ink-soft">No bill at your branches matches &quot;{bill}&quot;.</li>}
              {bills.map((b) => (
                <li key={b._id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 text-sm">
                    <DocLink href={`${base}/sales/${b._id}`} sub={`${formatDate(b.date)}, ${b.customer?.name ?? "Walk-in"}, ${b.branchName}`}>
                      {b.number}
                    </DocLink>
                  </div>
                  <span className="flex flex-wrap items-center gap-3">
                    <SalePill kind={b.status} />
                    <span className="font-semibold text-ink tabular-nums">{formatPaise(b.totals.totalPaise)}</span>
                    {(b.status === "completed" || b.status === "part_returned") && (
                      <>
                        <Link href={`${base}/sales/${b._id}/return`} className="text-sm font-semibold text-forest-800 hover:underline">
                          Return
                        </Link>
                        <Link href={`${base}/sales/${b._id}/exchange`} className="text-sm font-semibold text-forest-800 hover:underline">
                          Exchange
                        </Link>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <p className="mt-5 rounded-2xl bg-white/70 px-5 py-4 text-sm text-ink-soft ring-1 ring-line">Returns and exchanges are taken by a manager or the owner at this shop.</p>
      )}
      <Filters
        action={`${base}/returns`}
        q={query.q}
        placeholder="Return number, bill number or customer"
        selects={[{ name: "kind", label: "Type", value: query.kind ?? "", options: [{ value: "", label: "All types" }, ...RETURN_KINDS] }]}
      />
      <div className="mt-4 grid grid-cols-1 gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<RotateCcw className="size-5" aria-hidden="true" />} title={filtered ? "No return matches" : "No returns yet"}>
              {filtered ? "Try a different search." : "Returns, exchanges and cancelled bills are listed here."}
            </Empty>
          ) : (
            <DataTable
              caption="Returns, exchanges and cancelled bills"
              rows={list.rows}
              rowKey={(r) => r._id}
              columns={[
                { head: "Number", primary: true, cell: (r) => <DocLink href={`${base}/returns/${r._id}`}>{r.number}</DocLink> },
                { head: "Type", cell: (r) => <SalePill kind={r.kind} /> },
                { head: "Bill", cell: (r) => r.saleNumber },
                { head: "Date", cell: (r) => when(r.createdAt, timeZone) },
                { head: "Customer", cell: (r) => r.customerName || "Walk-in" },
                { head: "Pairs", align: "right", cell: (r) => r.totals.quantity },
                { head: "Value", align: "right", cell: (r) => formatPaise(r.totals.refundPaise) },
                { head: "By", cell: (r) => r.createdByName },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["record", "records"]} hrefFor={pageHref(`${base}/returns`, query)} />
      </div>
    </>
  );
}
