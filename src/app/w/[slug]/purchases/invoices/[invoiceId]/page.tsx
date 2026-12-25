import type { Metadata } from "next";
import { IndianRupee } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cancelInvoiceAction } from "@/app/actions/purchasing";
import { PageHeader } from "@/components/inventory/layout";
import { ConfirmAction, PrintButton } from "@/components/purchases/controls";
import { Card, DataTable, DocLink, Facts, ItemName, Pill, PrintHeader, TotalsList, invoicePill, money } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { PAYMENT_METHODS, formatDate, labelOf } from "@/lib/purchases/constants";
import { getInvoice, shopHeader } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Purchase invoice", robots: { index: false } };

export default function InvoicePage(props: PageProps<"/w/[slug]/purchases/invoices/[invoiceId]">) {
  return (
    <Shell>
      <Invoice {...props} />
    </Shell>
  );
}

async function Invoice({ params }: PageProps<"/w/[slug]/purchases/invoices/[invoiceId]">) {
  const { slug, invoiceId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const found = await getInvoice(ctx, invoiceId);
  if (!found) notFound();
  const { invoice: i, payments, returns, accountApplied, today } = found;
  const shop = await shopHeader(ctx);
  const w = `/w/${ctx.shop.slug}`;
  const base = `${w}/purchases/invoices`;
  const live = i.status === "confirmed";

  return (
    <>
      <PrintHeader shop={shop} title="Purchase invoice record" number={i.number} date={i.invoiceDate} />
      <div className="print:hidden">
        <PageHeader
          title={i.number}
          back={{ href: base, label: "Purchase invoices" }}
          description={<Pill kind={invoicePill(i, today)} />}
          actions={
            <>
              {live && i.outstandingPaise > 0 && (
                <Link href={`${w}/purchases/payments/new?supplier=${i.supplierId}&invoice=${i._id}`} className={primarySmall}>
                  <IndianRupee className="size-4" aria-hidden="true" />
                  Record payment
                </Link>
              )}
              {live && (
                <ConfirmAction
                  label="Cancel invoice"
                  tone="danger"
                  title={`Cancel ${i.number}?`}
                  body="Adds a reversing ledger entry. Payments against it become unused credit. Stock does not change: to send goods back, record a return instead."
                  confirmLabel="Cancel invoice"
                  reason
                  action={async ({ requestKey, reason }) => {
                    "use server";
                    return cancelInvoiceAction(ctx.shop.slug, { requestKey, reason, id: i._id });
                  }}
                />
              )}
              <PrintButton />
            </>
          }
        />
      </div>
      <div className="mt-5 grid grid-cols-1 gap-5 print:mt-0 print:gap-3">
        <Card>
          <Facts
            columns={4}
            items={[
              ["Supplier", <DocLink key="s" href={`${w}/suppliers/${i.supplierId}`}>{i.supplierName}</DocLink>],
              ["Supplier GSTIN", i.supplierGstin],
              ["Supplier invoice number", i.supplierInvoiceNo],
              ["Branch", i.branchName],
              ["Invoice date", formatDate(i.invoiceDate)],
              ["Payment due", formatDate(i.dueDate)],
              [
                "Goods receipts",
                <span key="r" className="flex flex-wrap gap-x-2">
                  {i.receiptIds.map((id, n) => (
                    <DocLink key={id} href={`${w}/purchases/receipts/${id}`}>
                      {i.receiptNumbers[n]}
                    </DocLink>
                  ))}
                </span>,
              ],
              [
                "Purchase orders",
                i.orderIds.length ? (
                  <span key="o" className="flex flex-wrap gap-x-2">
                    {i.orderIds.map((id, n) => (
                      <DocLink key={id} href={`${w}/purchases/orders/${id}`}>
                        {i.orderNumbers[n]}
                      </DocLink>
                    ))}
                  </span>
                ) : (
                  "Direct purchase"
                ),
              ],
              ["Recorded by", i.createdByName],
              ["Notes", i.notes],
              ...(i.cancelReason ? ([["Cancelled because", i.cancelReason]] as [string, string][]) : []),
            ]}
          />
        </Card>
        <Card title="Items" flush>
          <DataTable
            caption="Invoice items"
            rows={i.lines}
            rowKey={(l) => `${l.receiptId}-${l.variantId}`}
            columns={[
              { head: "Product", primary: true, cell: (l) => <ItemName item={l} /> },
              { head: "Pairs", align: "right", cell: (l) => (l.returnedQty ? `${l.quantity} (${l.returnedQty} returned)` : l.quantity) },
              { head: "Cost", align: "right", cell: (l) => money(l.unitCostPaise) },
              { head: "Discount", align: "right", cell: (l) => (l.discountPaise + l.invoiceDiscountPaise ? money(l.discountPaise + l.invoiceDiscountPaise) : "—") },
              { head: "Taxable", align: "right", cell: (l) => money(l.taxablePaise) },
              { head: "GST", align: "right", cell: (l) => `${money(l.cgstPaise + l.sgstPaise + l.igstPaise)} (${l.gstRate}%)` },
              { head: "Amount", align: "right", cell: (l) => money(l.totalPaise) },
            ]}
          />
          <div className="border-t border-line px-5 py-4 sm:px-6">
            <TotalsList
              totals={i.totals}
              extra={
                live
                  ? [
                      ["Paid", money(i.paidPaise)],
                      ...(i.creditedPaise ? ([["Returned", money(i.creditedPaise)]] as [string, string][]) : []),
                      ["Outstanding", money(i.outstandingPaise), true],
                    ]
                  : []
              }
            />
          </div>
        </Card>
        {(payments.length > 0 || accountApplied !== 0) && (
          <Card title="Payments against this invoice" flush className="print:hidden">
            <DataTable
              caption="Payments"
              rows={payments}
              rowKey={(p) => p._id}
              empty={`${money(accountApplied)} paid from account credit.`}
              columns={[
                { head: "Payment", primary: true, cell: (p) => <DocLink href={`${w}/purchases/payments/${p._id}`} sub={p.reference}>{p.number}</DocLink> },
                { head: "Date", cell: (p) => formatDate(p.date) },
                { head: "Method", cell: (p) => labelOf(PAYMENT_METHODS, p.method) },
                { head: "Applied here", align: "right", cell: (p) => money(p.appliedPaise) },
                { head: "State", cell: (p) => <Pill kind={p.status} /> },
              ]}
            />
          </Card>
        )}
        {returns.length > 0 && (
          <Card title="Returns" flush className="print:hidden">
            <DataTable
              caption="Returns"
              rows={returns}
              rowKey={(r) => r._id}
              columns={[
                { head: "Return", primary: true, cell: (r) => <DocLink href={`${w}/purchases/returns/${r._id}`}>{r.number}</DocLink> },
                { head: "Date", cell: (r) => formatDate(r.date) },
                { head: "Value", align: "right", cell: (r) => money(r.valuePaise) },
                { head: "State", cell: (r) => <Pill kind={r.status} label={r.status === "posted" ? "Returned" : undefined} /> },
              ]}
            />
          </Card>
        )}
      </div>
    </>
  );
}
