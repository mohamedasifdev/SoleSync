import type { Metadata } from "next";
import { ArrowLeftRight, Undo2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Facts, ItemName } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { DeliveryHistory } from "@/components/receipts/DeliveryHistory";
import { ReceiptDialog } from "@/components/receipts/ReceiptDialog";
import { CancelSale } from "@/components/sales/CancelSale";
import { BillTotals, SalePill, methodsText, when } from "@/components/sales/shared";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise, sizeSystemLabel } from "@/lib/inventory/constants";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { listDeliveries } from "@/lib/receipts/deliveries";
import { receiptDefaults } from "@/lib/receipts/documents";
import { missingParticulars } from "@/lib/receipts/model";
import { DOCUMENT_LABELS, payLabel } from "@/lib/sales/constants";
import { saleDetail } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Bill", robots: { index: false } };

export default function SalePage(props: PageProps<"/w/[slug]/sales/[saleId]">) {
  return (
    <Shell>
      <SaleDetail {...props} />
    </Shell>
  );
}

async function SaleDetail({ params }: PageProps<"/w/[slug]/sales/[saleId]">) {
  const { slug, saleId } = await params;
  const { ctx } = await requireWorkspace(slug, "sales.view");
  const [data, timeZone, receipt] = await Promise.all([saleDetail(ctx, saleId), shopTimeZone(ctx), receiptDefaults(ctx)]);
  if (!data) notFound();
  const history = can(ctx, "receipts.history") ? await listDeliveries(ctx.shop.id, data.sale._id) : null;
  const missing = missingParticulars(data.sale);
  const { sale: s, returns, returnsAllowed } = data;
  const base = `/w/${ctx.shop.slug}`;
  const open = s.status === "completed" || s.status === "part_returned";
  const back = (line: number) => s.returned.find((r) => r.line === line)?.quantity ?? 0;
  const profit = can(ctx, "sales.profit");
  const known = s.lines.filter((l) => l.costSource !== "none");
  const cancellable = can(ctx, "sales.cancel") && s.status === "completed" && !s.exchangeOf;

  return (
    <>
      <PageHeader
        back={{ href: `${base}/sales`, label: "Sales" }}
        title={s.number}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SalePill kind={s.status} />
            {when(s.offline?.soldAt ?? s.createdAt, timeZone)}, {s.branchName}
          </span>
        }
        actions={
          <>
            <ReceiptDialog target={{ slug: ctx.shop.slug, kind: "sale", id: s._id }} number={s.number} defaults={receipt} />
            {cancellable && (
              <CancelSale
                slug={ctx.shop.slug}
                saleId={s._id}
                number={s.number}
                refund={s.payments.length ? `Give back ${s.payments.map((p) => `${formatPaise(p.amountPaise)} by ${payLabel(p.method)}`).join(" and ")}.` : "Nothing was paid on this bill."}
                lines={s.lines.map((l) => ({ label: `${l.productName}, ${l.colour}, size ${l.size}`, quantity: l.quantity }))}
              />
            )}
            {open && returnsAllowed && (
              <>
                <Link href={`${base}/sales/${s._id}/return`} className={secondarySmall}>
                  <Undo2 className="size-4" aria-hidden="true" />
                  Return
                </Link>
                <Link href={`${base}/sales/${s._id}/exchange`} className={primarySmall}>
                  <ArrowLeftRight className="size-4" aria-hidden="true" />
                  Exchange
                </Link>
              </>
            )}
          </>
        }
      />
      <div className="mt-6 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 grid-cols-1 gap-5">
          {s.exchangeOf && (
            <p className="rounded-2xl bg-mint-100 px-5 py-3 text-sm text-forest-900">
              Given in exchange for goods from{" "}
              <Link href={`${base}/sales/${s.exchangeOf.saleId}`} className="font-semibold underline underline-offset-2">
                {s.exchangeOf.saleNumber}
              </Link>
              .
            </p>
          )}
          {s.offline && (
            <p className="rounded-2xl bg-mint-50 px-5 py-3 text-sm text-ink ring-1 ring-mint-200">
              Sold without internet as <strong>{s.offline.reference}</strong>
              {s.offline.deviceName && ` on ${s.offline.deviceName}`}. This bill was issued {when(s.createdAt, timeZone)}, when it was synchronized.
            </p>
          )}
          {missing.length > 0 && (
            <p className="rounded-2xl bg-warning-soft px-5 py-3 text-sm text-ink">
              GST rules ask for {missing.join(", and ")}, which {missing.length > 1 ? "were" : "was"} not recorded when this bill was made. A saved bill cannot be changed; add the details before the next one.
            </p>
          )}
          <Card title="Items" flush>
            <DataTable
              caption="Items on this bill"
              rows={s.lines.map((l, i) => ({ ...l, i }))}
              rowKey={(l) => String(l.i)}
              columns={[
                { head: "Item", primary: true, cell: (l) => <ItemName item={l} /> },
                { head: "Size", cell: (l) => `${sizeSystemLabel(l.sizeSystem)} ${l.size}` },
                { head: "Pairs", align: "right", cell: (l) => (back(l.i) ? `${l.quantity} (${back(l.i)} returned)` : l.quantity) },
                { head: "Price", align: "right", cell: (l) => <>{formatPaise(l.unitPricePaise)}{l.mrpPaise > l.unitPricePaise && <span className="block text-xs text-muted">MRP {formatPaise(l.mrpPaise)}</span>}</> },
                { head: "Discount", align: "right", cell: (l) => (l.discountPaise + l.billDiscountPaise ? `− ${formatPaise(l.discountPaise + l.billDiscountPaise)}` : "—") },
                ...(s.supplyType === "none" ? [] : [{ head: "GST", align: "right" as const, cell: (l: (typeof s.lines)[number]) => <>{l.gstRate}%{l.hsnCode && <span className="block text-xs text-muted">HSN {l.hsnCode}</span>}</> }]),
                { head: "Amount", align: "right", cell: (l) => <span className="font-semibold text-ink">{formatPaise(l.totalPaise)}</span> },
              ]}
            />
            <div className="border-t border-line px-5 py-5 sm:px-6">
              <BillTotals sale={s} />
            </div>
          </Card>
          {returns.length > 0 && (
            <Card title="Returns and exchanges" flush>
              <DataTable
                caption="Returns and exchanges on this bill"
                rows={returns}
                rowKey={(r) => r._id}
                columns={[
                  { head: "Number", primary: true, cell: (r) => <DocLink href={`${base}/returns/${r._id}`}>{r.number}</DocLink> },
                  { head: "Type", cell: (r) => <SalePill kind={r.kind} /> },
                  { head: "Date", cell: (r) => when(r.createdAt, timeZone) },
                  { head: "Pairs", align: "right", cell: (r) => r.totals.quantity },
                  { head: "Value", align: "right", cell: (r) => formatPaise(r.totals.refundPaise) },
                  { head: "New bill", cell: (r) => (r.exchange ? <DocLink href={`${base}/sales/${r.exchange.saleId}`}>{r.exchange.saleNumber}</DocLink> : "—") },
                ]}
              />
            </Card>
          )}
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-5">
          <Card title="Payment">
            <ul className="space-y-3 text-sm">
              {s.payments.length === 0 && <li className="text-muted">Nothing was due.</li>}
              {s.payments.map((p, i) => (
                <li key={i}>
                  <p className="flex justify-between gap-3 font-semibold text-ink">
                    <span>{payLabel(p.method)}</span>
                    <span className="tabular-nums">{formatPaise(p.amountPaise)}</span>
                  </p>
                  <p className="text-xs text-muted">
                    {p.method === "cash" ? (p.changePaise ? `${formatPaise(p.receivedPaise)} received, ${formatPaise(p.changePaise)} change` : "Exact amount") : p.method === "exchange" ? `Return ${p.reference}` : `${p.verification === "gateway" ? "Verified by the payment provider" : `Confirmed by ${s.cashierName}, not verified electronically`}${p.reference ? `. Reference ${p.reference}` : ""}`}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Details">
            <Facts
              columns={2}
              items={[
                ["Customer", s.customer ? <span key="c">{s.customer.name}<span className="block font-normal text-muted">{s.customer.mobile}</span></span> : "Walk-in"],
                ["Cashier", s.cashierName],
                ["Document", DOCUMENT_LABELS[s.documentType]],
                ...(s.supplyType === "none" ? [] : ([["Place of supply", s.placeOfSupply]] as [string, string][])),
                ...(s.customer?.gstin ? ([["Customer GSTIN", s.customer.gstin]] as [string, string][]) : []),
                ...(s.discountApprovedBy ? ([["Discount approved by", s.discountApprovedBy]] as [string, string][]) : []),
                ...(s.notes ? ([["Note", s.notes]] as [string, string][]) : []),
              ]}
            />
          </Card>
          {history && <DeliveryHistory rows={history} timeZone={timeZone} />}
          {profit && (
            <Card title="Cost and gross profit">
              {known.length ? (
                <>
                  <p className="text-2xl font-bold text-ink tabular-nums">{formatPaise(known.reduce((t, l) => t + l.taxablePaise - l.costPaise * l.quantity, 0))}</p>
                  <p className="mt-1 text-sm text-muted">
                    When billed, before GST, against a cost of {formatPaise(known.reduce((t, l) => t + l.costPaise * l.quantity, 0))}
                    {known.length < s.lines.length ? ". Lines without a recorded cost are left out" : ""}
                    {known.some((l) => l.costSource === "product") ? ". Some costs are the product's purchase price, not a goods receipt" : ""}. Only you can see this.
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted">No cost is recorded for these products, so profit is not worked out.</p>
              )}
            </Card>
          )}
        </div>
      </div>
      <p className="sr-only">Paid by {methodsText(s.payments)}</p>
    </>
  );
}
