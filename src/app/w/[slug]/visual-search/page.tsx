import type { Metadata } from "next";
import { ImageIcon } from "lucide-react";
import { Empty, PageHeader } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { PreparePanel } from "@/components/visual/PreparePanel";
import { VisualSearch } from "@/components/visual/VisualSearch";
import { catalogOptions } from "@/lib/inventory/catalog";
import { pictureForSearch } from "@/lib/inventory/images";
import { getProduct } from "@/lib/inventory/products";
import { stockScope } from "@/lib/inventory/scope";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";
import { visualIndex } from "@/lib/visual";

export const metadata: Metadata = { title: "Picture search", robots: { index: false } };

export default function VisualSearchPage(props: PageProps<"/w/[slug]/visual-search">) {
  return (
    <Shell>
      <Search {...props} />
    </Shell>
  );
}

async function Search({ params, searchParams }: PageProps<"/w/[slug]/visual-search">) {
  const { ctx } = await requireWorkspace((await params).slug, "visual.search");
  const wanted = first((await searchParams).product);
  const manage = can(ctx, "intelligence.manage");
  const [options, { on, total, ready, failed, pending, updatedAt }, product] = await Promise.all([catalogOptions(ctx), visualIndex(ctx), wanted && /^[a-f0-9]{24}$/i.test(wanted) ? getProduct(ctx, wanted) : null]);
  const index = { on, total, ready, failed, pending, updatedAt };
  const picture = product?.images[0]?.url ?? null;
  const open = index.on && index.ready > 0;
  return (
    <>
      <PageHeader title="Picture search" description="Find products of this shop that look like a photo." />
      <div className="mt-6 grid grid-cols-1 gap-5">
        {manage && !open && <PreparePanel slug={ctx.shop.slug} initial={index} />}
        {open ? (
          <VisualSearch
            key={product?.id ?? ""}
            slug={ctx.shop.slug}
            canBill={can(ctx, "billing.operate")}
            like={product && picture ? { id: product.id, name: product.name, image: picture, url: pictureForSearch(picture) } : null}
            choices={{
              categories: options.categories.filter((c) => !c.archived).flatMap((c) => [{ value: c.id, label: c.name }, ...c.subcategories.filter((s) => !s.archived).map((s) => ({ value: s.id, label: `${c.name}, ${s.name}` }))]),
              brands: options.brands.filter((b) => !b.archived).map((b) => ({ value: b.id, label: b.name })),
              branches: stockScope(ctx).branches.map((b) => ({ value: b.id, label: b.name })),
            }}
          />
        ) : (
          !manage && (
            <div className="card">
              <Empty icon={<ImageIcon className="size-5" aria-hidden="true" />} title="Picture search is not set up yet">
                The shop owner has to prepare the product pictures first, on this page.
              </Empty>
            </div>
          )
        )}
        {manage && open && <PreparePanel slug={ctx.shop.slug} initial={index} />}
      </div>
    </>
  );
}
