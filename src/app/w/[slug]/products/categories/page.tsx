import type { Metadata } from "next";
import { Suspense } from "react";
import { CatalogManager } from "@/components/inventory/CatalogManager";
import { PageHeader, PageSkeleton, SubNav, productTabs } from "@/components/inventory/layout";
import { Container } from "@/components/ui/Container";
import { listCatalog } from "@/lib/inventory/catalog";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Categories and brands", robots: { index: false } };

export default function CategoriesPage({ params }: PageProps<"/w/[slug]/products/categories">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={6} />}>
          <Categories params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Categories({ params }: Pick<PageProps<"/w/[slug]/products/categories">, "params">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "products.manage");
  const { categories, brands } = await listCatalog(ctx);
  return (
    <>
      <PageHeader title="Categories and brands" description="Your own lists, used when adding products and for filtering and stock reports. Anything in use is archived rather than deleted." />
      <SubNav label="Products sections" current="catalog" items={productTabs(ctx.shop.slug, { catalog: true, importing: can(ctx, "inventory.import") })} />
      <div className="mt-6">
        <CatalogManager slug={ctx.shop.slug} categories={categories} brands={brands} />
      </div>
    </>
  );
}
