import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { ReturnForm } from "@/components/purchases/ReturnForm";
import { Shell } from "@/components/purchases/Shell";
import { shopToday } from "@/lib/purchases/common";
import { getInvoice, getReceipt, stockAt } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Return to supplier", robots: { index: false } };

export default function ReturnPage(props: PageProps<"/w/[slug]/purchases/receipts/[receiptId]/return">) {
  return (
    <Shell>
      <Return {...props} />
    </Shell>
  );
}

async function Return({ params }: PageProps<"/w/[slug]/purchases/receipts/[receiptId]/return">) {
  const { slug, receiptId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const found = await getReceipt(ctx, receiptId);
  if (!found) notFound();
  const r = found.receipt;
  const back = `/w/${ctx.shop.slug}/purchases/receipts/${r._id}`;
  if (r.status !== "posted") redirect(back);
  const [stock, billed, today] = await Promise.all([stockAt(ctx, r.branchId, r.lines.map((l) => l.variantId)), r.invoiceId ? getInvoice(ctx, r.invoiceId) : null, shopToday(ctx)]);

  return (
    <>
      <PageHeader title={`Return goods from ${r.number}`} description={`To ${r.supplierName}, out of stock at ${r.branchName}`} back={{ href: back, label: r.number }} />
      <FreshAfterSave key={r._id}>
        <ReturnForm
          slug={ctx.shop.slug}
          receiptId={r._id}
          today={today}
          receivedDate={r.receivedDate}
          invoiceOutstanding={billed ? billed.invoice.outstandingPaise : null}
          lines={r.lines
            .filter((l) => l.acceptedQty > 0)
            .map((l) => {
              const line = billed?.invoice.lines.find((x) => x.receiptId === r._id && x.variantId === l.variantId);
              return {
                variantId: l.variantId,
                productName: l.productName,
                articleNumber: l.articleNumber,
                colour: l.colour,
                size: l.size,
                eligible: l.acceptedQty - l.returnedQty,
                inStock: stock[l.variantId] ?? 0,
                billed: line ? { totalPaise: line.totalPaise, quantity: line.quantity, returned: line.returnedQty } : null,
              };
            })}
        />
      </FreshAfterSave>
    </>
  );
}
