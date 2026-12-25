import type { Metadata } from "next";
import { Ban, CheckCircle2, PackageCheck, Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cancelOrderAction, confirmOrderAction } from "@/app/actions/purchasing";
import { PageHeader } from "@/components/inventory/layout";
import { ConfirmAction, PrintButton } from "@/components/purchases/controls";
import { Card, DataTable, DocLink, Facts, ItemName, Pill, PrintHeader, TotalsList, money } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { formatDate } from "@/lib/purchases/constants";
import { getOrder, getSupplier, shopHeader, supplierMoney } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Purchase order", robots: { index: false } };

export default function OrderPage(props: PageProps<"/w/[slug]/purchases/orders/[orderId]">) {
  return (
    <Shell>
      <Order {...props} />
    </Shell>
  );
}

async function Order({ params }: PageProps<"/w/[slug]/purchases/orders/[orderId]">) {
  const { slug, orderId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.view");
  const found = await getOrder(ctx, orderId);
  if (!found) notFound();
  const { order, receipts } = found;
  const [supplier, shop, account] = await Promise.all([getSupplier(ctx, order.supplierId), shopHeader(ctx), order.status === "draft" ? supplierMoney(ctx, order.supplierId) : null]);
  const w = `/w/${ctx.shop.slug}`;
  const base = `${w}/purchases/orders`;
  const costs = can(ctx, "purchases.costs");
  const approve = can(ctx, "purchases.approve");
  const receivable = (order.status === "ordered" || order.status === "partial") && can(ctx, "purchases.receive");
  const overLimit = account && supplier?.creditLimit && account.balance + (order.totals?.totalPaise ?? 0) > supplier.creditLimit;

  return (
    <>
      <PrintHeader shop={shop} title="Purchase order" number={order.number} date={order.orderDate} />
      <div className="print:hidden">
        <PageHeader
          title={order.number}
          back={{ href: base, label: "Purchase orders" }}
          description={<Pill kind={order.status} />}
          actions={
            <>
              {receivable && (
                <Link href={`${base}/${order._id}/receive`} className={primarySmall}>
                  <PackageCheck className="size-4" aria-hidden="true" />
                  Receive goods
                </Link>
              )}
              {order.status === "draft" && can(ctx, "purchases.order") && (
                <Link href={`${base}/${order._id}/edit`} className={secondarySmall}>
                  <Pencil className="size-4" aria-hidden="true" />
                  Edit draft
                </Link>
              )}
              {order.status === "draft" && approve && (
                <ConfirmAction
                  label="Confirm order"
                  tone="primary"
                  icon={<CheckCircle2 className="size-4" aria-hidden="true" />}
                  title={`Confirm ${order.number}?`}
                  body={
                    <>
                      <p>
                        {order.quantity} pairs from {order.supplierName} to {order.branchName}. After confirming, the order cannot be edited. Stock changes only when goods are received.
                      </p>
                      {overLimit ? <p className="mt-2 font-semibold text-critical">With this order you would owe more than the supplier&apos;s credit limit of {money(supplier!.creditLimit)}.</p> : null}
                    </>
                  }
                  confirmLabel="Confirm order"
                  action={confirmOrderAction.bind(null, ctx.shop.slug, order._id, order.revision)}
                />
              )}
              {["draft", "ordered", "partial"].includes(order.status) && approve && (
                <ConfirmAction
                  label={order.status === "partial" ? "Cancel pending pairs" : "Cancel order"}
                  tone="danger"
                  icon={<Ban className="size-4" aria-hidden="true" />}
                  title={`Cancel ${order.number}?`}
                  body={order.status === "partial" ? "No more goods can be received on this order. What already arrived stays in stock." : "No goods can be received on a cancelled order."}
                  confirmLabel="Cancel order"
                  reason
                  action={async ({ requestKey, reason }) => {
                    "use server";
                    return cancelOrderAction(ctx.shop.slug, { requestKey, reason, id: order._id });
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
              ["Supplier", can(ctx, "suppliers.view") ? <DocLink key="s" href={`${w}/suppliers/${order.supplierId}`}>{order.supplierName}</DocLink> : order.supplierName],
              ["Supplier GSTIN", supplier?.gstin],
              ["Deliver to", order.branchName],
              ["Order date", formatDate(order.orderDate)],
              ["Expected delivery", formatDate(order.expectedDate)],
              ["Drafted by", order.createdByName],
              ["Confirmed by", order.confirmedByName],
              ...(order.cancelReason ? ([["Cancelled because", order.cancelReason]] as [string, string][]) : []),
            ]}
          />
        </Card>
        <Card title="Items" flush>
          <DataTable
            caption="Items ordered"
            rows={order.lines}
            rowKey={(l) => l.variantId}
            columns={[
              { head: "Product", primary: true, cell: (l) => <ItemName item={l} /> },
              { head: "Ordered", align: "right", cell: (l) => l.quantity },
              { head: "Received", align: "right", cell: (l) => l.receivedQty },
              { head: "Pending", align: "right", cell: (l) => (order.status === "cancelled" ? 0 : Math.max(0, l.quantity - l.receivedQty)) },
              ...(costs
                ? [
                    { head: "Cost", align: "right" as const, cell: (l: (typeof order.lines)[number]) => money(l.unitCostPaise) },
                    { head: "Discount", align: "right" as const, cell: (l: (typeof order.lines)[number]) => (l.discountBp ? `${l.discountBp / 100}%` : "—") },
                    { head: "GST", align: "right" as const, cell: (l: (typeof order.lines)[number]) => `${l.gstRate}%` },
                    { head: "Amount", align: "right" as const, cell: (l: (typeof order.lines)[number]) => money(l.quantity * l.unitCostPaise!) },
                  ]
                : []),
            ]}
          />
          {order.totals && (
            <div className="border-t border-line px-5 py-4 sm:px-6">
              <TotalsList totals={order.totals} />
              <p className="mt-2 text-right text-xs text-muted">{order.taxMode === "inclusive" ? "Costs include GST." : "Costs exclude GST."}</p>
            </div>
          )}
        </Card>
        {(order.notes || order.terms) && (
          <Card>
            <Facts columns={2} items={[["Notes", order.notes], ["Terms", order.terms]]} />
          </Card>
        )}
        {receipts.length > 0 && (
          <Card title="Deliveries received" flush className="print:hidden">
            <DataTable
              caption="Goods receipts for this order"
              rows={receipts}
              rowKey={(r) => r._id}
              columns={[
                { head: "Receipt", primary: true, cell: (r) => <DocLink href={`${w}/purchases/receipts/${r._id}`} sub={r.deliveryRef}>{r.number}</DocLink> },
                { head: "Date", cell: (r) => formatDate(r.receivedDate) },
                { head: "Accepted", align: "right", cell: (r) => r.accepted },
                { head: "Rejected", align: "right", cell: (r) => r.rejected },
                { head: "By", cell: (r) => r.receivedByName },
                { head: "State", cell: (r) => <Pill kind={r.status} label={r.status === "posted" ? "Received" : undefined} /> },
              ]}
            />
          </Card>
        )}
      </div>
    </>
  );
}
