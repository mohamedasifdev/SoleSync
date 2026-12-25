import type { Metadata } from "next";
import { Truck } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { DirectForm } from "@/components/purchases/DirectForm";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { shopToday } from "@/lib/purchases/common";
import { shopHeader, supplierOptions } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Direct purchase", robots: { index: false } };

export default function DirectPage(props: PageProps<"/w/[slug]/purchases/direct">) {
  return (
    <Shell>
      <Direct {...props} />
    </Shell>
  );
}

async function Direct({ params, searchParams }: PageProps<"/w/[slug]/purchases/direct">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const [suppliers, shop, today] = await Promise.all([supplierOptions(ctx), shopHeader(ctx), shopToday(ctx)]);
  const supplier = first((await searchParams).supplier);
  const w = `/w/${ctx.shop.slug}`;
  return (
    <>
      <PageHeader title="Direct purchase" description="Goods bought without a purchase order: the bill, the stock and any payment in one step." back={{ href: `${w}/purchases`, label: "Purchases" }} />
      {suppliers.length === 0 ? (
        <div className="card mt-6">
          <Empty
            icon={<Truck className="size-5" aria-hidden="true" />}
            title="Add a supplier first"
            action={
              <Link href={`${w}/suppliers/new`} className={primarySmall}>
                Add supplier
              </Link>
            }
          >
            Every purchase is recorded against a supplier.
          </Empty>
        </div>
      ) : (
        <FreshAfterSave key={supplier ?? "new"}>
          <DirectForm
            slug={ctx.shop.slug}
            suppliers={suppliers}
            branches={ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name }))}
            shopGstin={shop.gstin}
            today={today}
            initialSupplier={supplier}
            initialBranch={ctx.currentBranch?.id}
          />
        </FreshAfterSave>
      )}
    </>
  );
}
