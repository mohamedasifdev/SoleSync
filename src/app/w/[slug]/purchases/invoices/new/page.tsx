import type { Metadata } from "next";
import { PackageCheck } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { InvoiceForm } from "@/components/purchases/InvoiceForm";
import { Card, DocLink } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { shopToday } from "@/lib/purchases/common";
import { getSupplier, orderPricing, shopHeader, supplierOptions, unbilledReceipts } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Record invoice", robots: { index: false } };

export default function NewInvoicePage(props: PageProps<"/w/[slug]/purchases/invoices/new">) {
  return (
    <Shell>
      <NewInvoice {...props} />
    </Shell>
  );
}

async function NewInvoice({ params, searchParams }: PageProps<"/w/[slug]/purchases/invoices/new">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const sp = await searchParams;
  const supplierId = first(sp.supplier);
  const w = `/w/${ctx.shop.slug}`;
  const supplier = supplierId ? await getSupplier(ctx, supplierId) : null;
  const header = <PageHeader title="Record invoice" description={supplier ? `From ${supplier.name}` : "Whose bill is it?"} back={{ href: `${w}/purchases/invoices`, label: "Purchase invoices" }} />;

  if (!supplier) {
    const suppliers = await supplierOptions(ctx, true);
    return (
      <>
        {header}
        <Card className="mt-6 max-w-xl" title="Choose the supplier">
          {suppliers.length === 0 ? (
            <p className="text-sm text-muted">Add a supplier first.</p>
          ) : (
            <ul className="divide-y divide-line">
              {suppliers.map((s) => (
                <li key={s.id} className="py-2.5">
                  <DocLink href={`${w}/purchases/invoices/new?supplier=${s.id}`}>{s.name}</DocLink>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </>
    );
  }

  const receipts = await unbilledReceipts(ctx, supplier.id);
  if (receipts.length === 0) {
    return (
      <>
        {header}
        <div className="card mt-6">
          <Empty
            icon={<PackageCheck className="size-5" aria-hidden="true" />}
            title="No goods waiting for an invoice"
            action={
              <Link href={`${w}/purchases/direct?supplier=${supplier.id}`} className={primarySmall}>
                Make a direct purchase
              </Link>
            }
          >
            An invoice covers goods received on a purchase order. For goods bought without an order, record a direct purchase, which also adds the stock.
          </Empty>
        </div>
      </>
    );
  }

  const [orders, shop, today] = await Promise.all([orderPricing(ctx, receipts.map((r) => r.orderId).filter(Boolean) as string[]), shopHeader(ctx), shopToday(ctx)]);
  const chosen = receipts.find((r) => r._id === first(sp.receipt)) ?? receipts[0];
  const from = orders.find((o) => o._id === chosen.orderId);

  return (
    <>
      {header}
      <FreshAfterSave key={`${supplier.id}:${first(sp.receipt) ?? ""}`}>
        <InvoiceForm
          slug={ctx.shop.slug}
          supplier={{ id: supplier.id, name: supplier.name, gstin: supplier.gstin }}
          initialReceipt={first(sp.receipt)}
          shopGstin={shop.gstin}
          today={today}
          // The order's tax settings carry over; its bill-level discount and freight are confirmed against the invoice.
          initialPricing={from ?? undefined}
          receipts={receipts.map((r) => ({
            id: r._id,
            number: r.number,
            branchName: r.branchName,
            receivedDate: r.receivedDate,
            orderNumber: r.orderNumber,
            lines: r.lines
              .filter((l) => l.acceptedQty > l.returnedQty)
              .map((l) => ({
                variantId: l.variantId,
                productName: l.productName,
                articleNumber: l.articleNumber,
                colour: l.colour,
                size: l.size,
                quantity: l.acceptedQty - l.returnedQty,
                unitCostPaise: l.unitCostPaise!,
                discountBp: l.discountBp!,
                gstRate: l.gstRate,
              })),
          }))}
        />
      </FreshAfterSave>
    </>
  );
}
