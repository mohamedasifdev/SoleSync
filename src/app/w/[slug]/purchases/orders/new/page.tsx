import type { Metadata } from "next";
import { Truck } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { OrderForm } from "@/components/purchases/OrderForm";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { shopToday } from "@/lib/purchases/common";
import { parseItems } from "@/lib/intelligence/links";
import { shopHeader, suggestedEntries, supplierOptions } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "New purchase order", robots: { index: false } };

export default function NewOrderPage(props: PageProps<"/w/[slug]/purchases/orders/new">) {
  return (
    <Shell>
      <NewOrder {...props} />
    </Shell>
  );
}

async function NewOrder({ params, searchParams }: PageProps<"/w/[slug]/purchases/orders/new">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.order");
  const [suppliers, shop, today] = await Promise.all([supplierOptions(ctx), shopHeader(ctx), shopToday(ctx)]);
  const sp = await searchParams;
  const supplier = first(sp.supplier);
  const w = `/w/${ctx.shop.slug}`;
  const branches = ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name }));
  const branchId = branches.find((b) => b.id === first(sp.branch))?.id ?? ctx.currentBranch?.id;
  // Sizes suggested on the restock page. Only this shop's own, and only filled in: saving stays with the person.
  const wanted = parseItems(first(sp.items));
  const suggested = wanted.length && branchId ? await suggestedEntries(ctx, wanted, branchId) : [];
  return (
    <>
      <PageHeader title="New purchase order" back={{ href: `${w}/purchases/orders`, label: "Purchase orders" }} />
      {suppliers.length === 0 || branches.length === 0 ? (
        <div className="card mt-6">
          <Empty
            icon={<Truck className="size-5" aria-hidden="true" />}
            title={branches.length === 0 ? "No branch assigned" : "Add a supplier first"}
            action={
              can(ctx, "suppliers.manage") && (
                <Link href={`${w}/suppliers/new`} className={primarySmall}>
                  Add supplier
                </Link>
              )
            }
          >
            {branches.length === 0 ? "Ask the shop owner to assign you to a branch." : "A purchase order is made for one of your active suppliers."}
          </Empty>
        </div>
      ) : (
        <FreshAfterSave key={`${supplier ?? "new"}|${first(sp.items) ?? ""}`}>
          {suggested.length > 0 && <p className="mt-5 rounded-2xl bg-mint-100 px-5 py-3.5 text-sm text-ink">Filled in from the restock suggestions. Check the supplier, pairs and costs before saving; nothing has been ordered yet.</p>}
          <OrderForm slug={ctx.shop.slug} costs={can(ctx, "purchases.costs")} suppliers={suppliers} branches={branches} shopGstin={shop.gstin} today={today} initialSupplier={supplier} initialBranch={branchId} initialEntries={suggested} />
        </FreshAfterSave>
      )}
    </>
  );
}
