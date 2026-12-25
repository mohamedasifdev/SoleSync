import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { ReceiveForm } from "@/components/purchases/ReceiveForm";
import { Shell } from "@/components/purchases/Shell";
import { shopToday } from "@/lib/purchases/common";
import { getOrder } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Receive goods", robots: { index: false } };

export default function ReceivePage(props: PageProps<"/w/[slug]/purchases/orders/[orderId]/receive">) {
  return (
    <Shell>
      <Receive {...props} />
    </Shell>
  );
}

async function Receive({ params }: PageProps<"/w/[slug]/purchases/orders/[orderId]/receive">) {
  const { slug, orderId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.receive");
  const found = await getOrder(ctx, orderId);
  if (!found) notFound();
  const { order } = found;
  const back = `/w/${ctx.shop.slug}/purchases/orders/${order._id}`;
  if (order.status !== "ordered" && order.status !== "partial") redirect(back);
  return (
    <>
      <PageHeader title={`Receive ${order.number}`} description={`From ${order.supplierName}`} back={{ href: back, label: order.number }} />
      <FreshAfterSave key={order._id}>
        <ReceiveForm
          slug={ctx.shop.slug}
          orderId={order._id}
          branchId={order.branchId}
          branchName={order.branchName}
          today={await shopToday(ctx)}
          lines={order.lines.map((l) => ({ variantId: l.variantId, productName: l.productName, articleNumber: l.articleNumber, colour: l.colour, size: l.size, ordered: l.quantity, received: l.receivedQty }))}
        />
      </FreshAfterSave>
    </>
  );
}
