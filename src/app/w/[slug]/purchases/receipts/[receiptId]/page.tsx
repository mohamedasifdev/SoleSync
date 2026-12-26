import type { Metadata } from "next";
import { Barcode, FileText, Undo2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { reverseReceiptAction } from "@/app/actions/purchasing";
import { PageHeader } from "@/components/inventory/layout";
import { ConfirmAction, PrintButton } from "@/components/purchases/controls";
import { Card, DataTable, DocLink, Facts, ItemName, Pill, PrintHeader, money } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { formatDate } from "@/lib/purchases/constants";
import { getReceipt, shopHeader } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Goods receipt", robots: { index: false } };

export default function ReceiptPage(props: PageProps<"/w/[slug]/purchases/receipts/[receiptId]">) {
  return (
    <Shell>
      <Receipt {...props} />
    </Shell>
  );
}

async function Receipt({ params }: PageProps<"/w/[slug]/purchases/receipts/[receiptId]">) {
  const { slug, receiptId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.view");
  const found = await getReceipt(ctx, receiptId);
  if (!found) notFound();
  const { receipt: r, returns } = found;
  const shop = await shopHeader(ctx);
  const w = `/w/${ctx.shop.slug}`;
  const base = `${w}/purchases/receipts`;
  const finance = can(ctx, "purchases.finance");
  const costs = can(ctx, "purchases.costs");
  const posted = r.status === "posted";
  const returnable = r.accepted > r.returned;

  return (
    <>
      <PrintHeader shop={shop} title="Goods receipt note" number={r.number} date={r.receivedDate} />
      <div className="print:hidden">
        <PageHeader
          title={r.number}
          back={{ href: base, label: "Goods received" }}
          description={<Pill kind={r.status} label={posted ? "Received into stock" : undefined} />}
          actions={
            <>
              {finance && posted && !r.invoiceId && returnable && (
                <Link href={`${w}/purchases/invoices/new?supplier=${r.supplierId}&receipt=${r._id}`} className={primarySmall}>
                  <FileText className="size-4" aria-hidden="true" />
                  Record invoice
                </Link>
              )}
              {finance && posted && returnable && (
                <Link href={`${base}/${r._id}/return`} className={secondarySmall}>
                  <Undo2 className="size-4" aria-hidden="true" />
                  Return to supplier
                </Link>
              )}
              {finance && posted && !r.invoiceId && r.returned === 0 && (
                <ConfirmAction
                  label="Reverse receipt"
                  tone="danger"
                  title={`Reverse ${r.number}?`}
                  body={`Takes its ${r.accepted} pairs out of stock and makes them pending on the order again. Use this only for a receipt entered by mistake. It is refused if the pairs are no longer in stock.`}
                  confirmLabel="Reverse receipt"
                  reason
                  action={async ({ requestKey, reason }) => {
                    "use server";
                    return reverseReceiptAction(ctx.shop.slug, { requestKey, reason, id: r._id });
                  }}
                />
              )}
              {posted && r.accepted > 0 && can(ctx, "labels.print") && (
                <Link href={`${w}/barcodes/print?from=receipt&id=${r._id}`} className={secondarySmall}>
                  <Barcode className="size-4" aria-hidden="true" />
                  Print labels
                </Link>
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
              ["Supplier", <DocLink key="s" href={`${w}/suppliers/${r.supplierId}`}>{r.supplierName}</DocLink>],
              ["Received at", r.branchName],
              ["Received on", formatDate(r.receivedDate)],
              ["Received by", r.receivedByName],
              ["Purchase order", r.orderId ? <DocLink key="o" href={`${w}/purchases/orders/${r.orderId}`}>{r.orderNumber}</DocLink> : "Direct purchase"],
              ["Delivery reference", r.deliveryRef],
              ...(finance ? ([["Invoice", r.invoiceId ? <DocLink key="i" href={`${w}/purchases/invoices/${r.invoiceId}`}>{r.invoiceNumber}</DocLink> : "Not invoiced"]] as [string, React.ReactNode][]) : []),
              ["Notes", r.notes],
              ...(r.reverseReason ? ([["Reversed because", r.reverseReason]] as [string, string][]) : []),
            ]}
          />
        </Card>
        <Card title="Items" flush>
          <DataTable
            caption="Items received"
            rows={r.lines}
            rowKey={(l) => l.variantId}
            columns={[
              { head: "Product", primary: true, cell: (l) => <ItemName item={l} /> },
              { head: "Accepted", align: "right", cell: (l) => l.acceptedQty },
              { head: "Rejected", align: "right", cell: (l) => (l.rejectedQty ? `${l.rejectedQty}: ${l.rejectReason}` : 0) },
              { head: "Returned since", align: "right", cell: (l) => l.returnedQty },
              ...(costs ? [{ head: "Cost per pair", align: "right" as const, cell: (l: (typeof r.lines)[number]) => money(l.unitCostPaise) }] : []),
            ]}
          />
        </Card>
        {returns.length > 0 && (
          <Card title="Returns from this receipt" flush className="print:hidden">
            <DataTable
              caption="Returns"
              rows={returns}
              rowKey={(x) => x._id}
              columns={[
                { head: "Return", primary: true, cell: (x) => <DocLink href={`${w}/purchases/returns/${x._id}`}>{x.number}</DocLink> },
                { head: "Date", cell: (x) => formatDate(x.date) },
                { head: "Pairs", align: "right", cell: (x) => x.lines.reduce((s, l) => s + l.quantity, 0) },
                { head: "State", cell: (x) => <Pill kind={x.status} label={x.status === "posted" ? "Returned" : undefined} /> },
              ]}
            />
          </Card>
        )}
      </div>
    </>
  );
}
