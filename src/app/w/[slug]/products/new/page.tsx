import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader, PageSkeleton } from "@/components/inventory/layout";
import { ProductForm } from "@/components/inventory/ProductForm";
import { Container } from "@/components/ui/Container";
import { catalogOptions } from "@/lib/inventory/catalog";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Add product", robots: { index: false } };

export default function NewProductPage({ params }: PageProps<"/w/[slug]/products/new">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={4} />}>
          <NewProduct params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function NewProduct({ params }: Pick<PageProps<"/w/[slug]/products/new">, "params">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "products.manage");
  const options = await catalogOptions(ctx);
  const branches = can(ctx, "inventory.manage") ? ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name })) : [];
  return (
    <>
      <PageHeader title="Add product" description="One product is one style (article). Its sizes and colours become the items you stock and sell." back={{ href: `/w/${ctx.shop.slug}/products`, label: "Products" }} />
      <div className="mt-6">
        <ProductForm
          slug={ctx.shop.slug}
          options={options}
          openingBranches={branches}
          defaultBranchId={ctx.currentBranch?.id ?? null}
          initial={{
            name: "",
            articleNumber: "",
            brandId: "",
            categoryId: "",
            subcategoryId: "",
            gender: "",
            description: "",
            material: "",
            purchasePrice: "",
            mrp: "",
            sellingPrice: "",
            gstRate: "5",
            hsnCode: "",
            sizeSystem: "uk",
            sizes: [],
            colours: [],
            lowStockThreshold: "2",
            status: "active",
            images: [],
          }}
        />
      </div>
    </>
  );
}
