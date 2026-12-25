import type { Metadata } from "next";
import { Plus, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { PageHeader, SubNav } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Figures, Pill, money, purchaseTabs } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { countFormat } from "@/lib/inventory/constants";
import { PAYMENT_METHODS, formatDate, labelOf } from "@/lib/purchases/constants";
import { purchaseOverview } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Purchases", robots: { index: false } };

export default function PurchasesPage(props: PageProps<"/w/[slug]/purchases">) {
  return (
    <Shell>
      <Overview {...props} />
    </Shell>
  );
}

async function Overview({ params }: PageProps<"/w/[slug]/purchases">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.view");
  const o = await purchaseOverview(ctx);
  const f = o.finance;
  const w = `/w/${ctx.shop.slug}`;
  const base = `${w}/purchases`;
  const owner = can(ctx, "purchases.finance");

  const figures = [
    ...(f
      ? [
          { label: "Total purchases", value: money(f.purchases), note: `${countFormat.format(f.invoices)} ${f.invoices === 1 ? "invoice" : "invoices"}` },
          { label: "To pay suppliers", value: money(f.outstanding), note: f.advances ? `${money(f.advances)} held as advance` : undefined },
          { label: "Overdue", value: money(f.overdueTotal), note: `${f.overdueCount} ${f.overdueCount === 1 ? "invoice" : "invoices"}`, tone: f.overdueCount ? ("bad" as const) : undefined },
        ]
      : []),
    { label: "Orders awaiting delivery", value: countFormat.format(o.pending + o.partial), note: o.drafts ? `${o.drafts} still in draft` : undefined },
    { label: "Of those, partially received", value: countFormat.format(o.partial) },
    { label: "Suppliers", value: countFormat.format(o.suppliers), note: `${o.activeSuppliers} active` },
  ];
  const max = Math.max(1, ...(f?.trend.map((t) => t.total) ?? [0]));

  return (
    <>
      <PageHeader
        title="Purchases"
        description={owner ? "Orders, deliveries, supplier bills and payments." : "Orders and deliveries for your branches."}
        actions={
          <>
            <Link href={`${base}/orders/new`} className={primarySmall}>
              <Plus className="size-4" aria-hidden="true" />
              New purchase order
            </Link>
            {owner && (
              <Link href={`${base}/direct`} className={secondarySmall}>
                <ShoppingBag className="size-4" aria-hidden="true" />
                Direct purchase
              </Link>
            )}
          </>
        }
      />
      <SubNav label="Purchase sections" current="overview" items={purchaseTabs(ctx.shop.slug, owner)} />

      <div className="mt-5 grid grid-cols-1 gap-5">
        <Figures items={figures} />

        <Card title="Awaiting delivery" flush action={<DocLink href={`${base}/orders?status=open`}>All open orders</DocLink>}>
          <DataTable
            caption="Orders with goods still to arrive"
            empty="No orders are waiting for goods."
            rows={o.openOrders}
            rowKey={(r) => r._id}
            columns={[
              { head: "Order", primary: true, cell: (r) => <DocLink href={`${base}/orders/${r._id}`} sub={r.supplierName}>{r.number}</DocLink> },
              { head: "Branch", cell: (r) => r.branchName },
              { head: "Expected", cell: (r) => formatDate(r.expectedDate) },
              { head: "Received", align: "right", cell: (r) => `${r.received} of ${r.quantity}` },
              {
                head: "Action",
                cell: (r) => (
                  <Link href={`${base}/orders/${r._id}/receive`} className="font-semibold text-forest-800 hover:underline">
                    Receive goods
                  </Link>
                ),
              },
            ]}
          />
        </Card>

        {f && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <Card title="Purchases by month" className="lg:col-span-2">
              {f.invoices === 0 ? (
                <p className="text-sm text-muted">Monthly totals appear once purchase invoices are recorded.</p>
              ) : (
                <ol className="grid grid-cols-6 items-end gap-2 sm:gap-4">
                  {f.trend.map((t) => (
                    <li key={t.month} className="grid min-w-0 gap-1 text-center">
                      <span className="truncate text-[11px] font-semibold text-ink tabular-nums sm:text-xs" title={money(t.total)}>
                        {t.total ? new Intl.NumberFormat("en-IN", { notation: "compact", style: "currency", currency: "INR", maximumFractionDigits: 1 }).format(t.total / 100) : "0"}
                      </span>
                      <span className="flex h-32 items-end" aria-hidden="true">
                        <span className="w-full rounded-t-[4px] bg-chart" style={{ height: `${t.total ? Math.max(3, (t.total / max) * 100) : 0}%` }} />
                      </span>
                      <span className="border-t border-line pt-1 text-xs text-muted">{new Date(`${t.month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" })}</span>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
            <Card title="Top suppliers">
              {f.top.length === 0 ? (
                <p className="text-sm text-muted">No purchases in the last 12 months.</p>
              ) : (
                <>
                  <p className="-mt-2 mb-3 text-xs text-muted">By purchase value, last 12 months</p>
                  <ol className="grid gap-3">
                    {f.top.map((s) => (
                      <li key={s.id} className="text-sm">
                        <div className="flex items-baseline justify-between gap-3">
                          <DocLink href={`${w}/suppliers/${s.id}`}>{s.name}</DocLink>
                          <span className="shrink-0 font-semibold text-ink tabular-nums">{money(s.total)}</span>
                        </div>
                        <div className="mt-1 h-2 rounded-full bg-mint-50" aria-hidden="true">
                          <div className="h-2 rounded-full bg-chart" style={{ width: `${(s.total / f.top[0].total) * 100}%` }} />
                        </div>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </Card>
          </div>
        )}

        {f && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Card title="Recent purchases" flush action={<DocLink href={`${base}/invoices`}>All invoices</DocLink>}>
              <DataTable
                caption="Recent purchase invoices"
                empty="No purchases recorded yet."
                rows={f.recentInvoices}
                rowKey={(r) => r._id}
                columns={[
                  { head: "Invoice", primary: true, cell: (r) => <DocLink href={`${base}/invoices/${r._id}`} sub={r.supplierName}>{r.number}</DocLink> },
                  { head: "Date", cell: (r) => formatDate(r.invoiceDate) },
                  { head: "Total", align: "right", cell: (r) => money(r.totalPaise) },
                ]}
              />
            </Card>
            <Card title="Recent supplier payments" flush action={<DocLink href={`${base}/payments`}>All payments</DocLink>}>
              <DataTable
                caption="Recent payments"
                empty="No payments recorded yet."
                rows={f.recentPayments}
                rowKey={(r) => r._id}
                columns={[
                  { head: "Payment", primary: true, cell: (r) => <DocLink href={`${base}/payments/${r._id}`} sub={r.supplierName}>{r.number}</DocLink> },
                  { head: "Date", cell: (r) => formatDate(r.date) },
                  { head: "Method", cell: (r) => labelOf(PAYMENT_METHODS, r.method) },
                  { head: "Amount", align: "right", cell: (r) => money(r.amountPaise) },
                ]}
              />
            </Card>
          </div>
        )}

        {f && (
          <Card title="Bills due next" flush action={<DocLink href={`${base}/invoices?status=overdue`}>Overdue invoices</DocLink>}>
            <DataTable
              caption="Outstanding invoices by due date"
              empty="Nothing is outstanding."
              rows={f.dueSoon}
              rowKey={(r) => r._id}
              columns={[
                { head: "Invoice", primary: true, cell: (r) => <DocLink href={`${base}/invoices/${r._id}`} sub={r.supplierName}>{r.number}</DocLink> },
                { head: "Due", cell: (r) => formatDate(r.dueDate) },
                { head: "Outstanding", align: "right", cell: (r) => money(r.outstandingPaise) },
                { head: "State", cell: (r) => <Pill kind={r.dueDate < f.today ? "overdue" : r.paymentStatus === "partial" ? "part_paid" : "unpaid"} /> },
              ]}
            />
          </Card>
        )}

        {!f && (
          <Card title="Recently received" flush>
            <DataTable
              caption="Recent goods receipts"
              empty="Nothing has been received yet."
              rows={o.recentReceipts}
              rowKey={(r) => r._id}
              columns={[
                { head: "Receipt", primary: true, cell: (r) => <DocLink href={`${base}/receipts/${r._id}`} sub={r.supplierName}>{r.number}</DocLink> },
                { head: "Date", cell: (r) => formatDate(r.receivedDate) },
                { head: "Branch", cell: (r) => r.branchName },
                { head: "Pairs", align: "right", cell: (r) => r.accepted },
              ]}
            />
          </Card>
        )}
      </div>
    </>
  );
}
