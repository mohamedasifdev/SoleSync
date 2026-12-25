import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import type { Entry } from "@/components/purchases/LineEditor";
import { OrderForm } from "@/components/purchases/OrderForm";
import { Shell } from "@/components/purchases/Shell";
import { paiseToInput } from "@/lib/inventory/constants";
import { shopToday } from "@/lib/purchases/common";
import { getOrder, itemsFor, shopHeader, supplierOptions } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Edit purchase order", robots: { index: false } };

export default function EditOrderPage(props: PageProps<"/w/[slug]/purchases/orders/[orderId]/edit">) {
  return (
    <Shell>
      <Edit {...props} />
    </Shell>
  );
}

async function Edit({ params }: PageProps<"/w/[slug]/purchases/orders/[orderId]/edit">) {
  const { slug, orderId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.order");
  const found = await getOrder(ctx, orderId);
  if (!found) notFound();
  const { order } = found;
  const w = `/w/${ctx.shop.slug}`;
  if (order.status !== "draft") redirect(`${w}/purchases/orders/${order._id}`);

  const costs = can(ctx, "purchases.costs");
  const productIds = [...new Set(order.lines.map((l) => l.productId))];
  const [products, suppliers, shop, today] = await Promise.all([itemsFor(ctx, productIds, order.branchId), supplierOptions(ctx), shopHeader(ctx), shopToday(ctx)]);

  // Refill the grids from the saved lines. A size made inactive since then stays on the draft.
  const entries: Entry[] = productIds.flatMap((productId) => {
    const product = products.find((p) => p.productId === productId);
    if (!product) return [];
    const lines = order.lines.filter((l) => l.productId === productId);
    for (const l of lines) {
      if (!product.variants.some((v) => v.id === l.variantId)) {
        product.variants.push({ id: l.variantId, sku: l.sku, size: l.size, colour: l.colour, colourHex: l.colourHex, stock: 0, cost: null, lastCost: null });
      }
    }
    const cost = costs ? paiseToInput(lines[0].unitCostPaise) : "";
    return [
      {
        product,
        qty: Object.fromEntries(lines.map((l) => [l.variantId, String(l.quantity)])),
        cost,
        costBy: costs ? Object.fromEntries(lines.filter((l) => paiseToInput(l.unitCostPaise) !== cost).map((l) => [l.variantId, paiseToInput(l.unitCostPaise)])) : {},
        discount: costs && lines[0].discountBp ? String(lines[0].discountBp / 100) : "",
        gst: lines[0].gstRate,
      },
    ];
  });

  return (
    <>
      <PageHeader title={`Edit ${order.number}`} back={{ href: `${w}/purchases/orders/${order._id}`, label: order.number }} />
      <FreshAfterSave key={`${order._id}:${order.revision}`}>
        <OrderForm
          slug={ctx.shop.slug}
          costs={costs}
          suppliers={suppliers}
          branches={ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name }))}
          shopGstin={shop.gstin}
          today={today}
          draft={{
            id: order._id,
            number: order.number,
            revision: order.revision,
            supplierId: order.supplierId,
            branchId: order.branchId,
            orderDate: order.orderDate,
            expectedDate: order.expectedDate,
            notes: order.notes,
            terms: order.terms,
            entries,
            pricing: costs ? order : undefined,
          }}
        />
      </FreshAfterSave>
    </>
  );
}
