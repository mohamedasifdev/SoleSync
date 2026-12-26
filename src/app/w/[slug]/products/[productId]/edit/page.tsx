import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader, PageSkeleton } from "@/components/inventory/layout";
import { ProductForm } from "@/components/inventory/ProductForm";
import { Container } from "@/components/ui/Container";
import { secondarySmall } from "@/components/workspace/styles";
import { catalogOptions } from "@/lib/inventory/catalog";
import { normalizeKey, paiseToInput } from "@/lib/inventory/constants";
import { getProduct } from "@/lib/inventory/products";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Edit product", robots: { index: false } };

export default function EditProductPage({ params }: PageProps<"/w/[slug]/products/[productId]/edit">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={4} />}>
          <EditProduct params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function EditProduct({ params }: Pick<PageProps<"/w/[slug]/products/[productId]/edit">, "params">) {
  const { slug, productId } = await params;
  const { ctx } = await requireWorkspace(slug, "products.manage");
  // Owners see every branch, so the stock lock below covers all of them.
  const [p, options] = await Promise.all([getProduct(ctx, productId), catalogOptions(ctx)]);
  if (!p) notFound();
  const base = `/w/${ctx.shop.slug}/products/${p.id}`;
  if (p.status === "archived") {
    return (
      <>
        <PageHeader title={`Edit ${p.name}`} back={{ href: base, label: p.name }} />
        <div className="card mt-6 max-w-xl p-6">
          <p className="font-semibold text-ink">This product is archived.</p>
          <p className="mt-1 text-sm text-muted">Restore it from the product page to edit it.</p>
          <Link href={base} className={`${secondarySmall} mt-4`}>
            Back to product
          </Link>
        </div>
      </>
    );
  }
  const locked: Record<string, number> = {};
  for (const v of p.variants) {
    const pairs = Object.values(v.stock).reduce((s, c) => s + c.quantity, 0);
    if (pairs > 0) locked[`${normalizeKey(v.size)}|${normalizeKey(v.colour)}`] = pairs;
  }
  return (
    <>
      <PageHeader title={`Edit ${p.name}`} description={`Article ${p.articleNumber}. Existing SKUs keep their codes even if the article number changes.`} back={{ href: base, label: p.name }} />
      <div className="mt-6">
        <ProductForm
          slug={ctx.shop.slug}
          productId={p.id}
          options={options}
          lockedVariants={locked}
          barcodes={Object.fromEntries(p.variants.map((v) => [`${normalizeKey(v.size)}|${normalizeKey(v.colour)}`, v.barcode]))}
          initial={{
            name: p.name,
            articleNumber: p.articleNumber,
            brandId: p.brandId,
            categoryId: p.categoryId,
            subcategoryId: p.subcategoryId,
            gender: p.gender,
            description: p.description,
            material: p.material,
            purchasePrice: paiseToInput(p.purchasePrice),
            mrp: paiseToInput(p.mrp),
            sellingPrice: paiseToInput(p.sellingPrice),
            gstRate: String(p.gstRate),
            hsnCode: p.hsnCode,
            sizeSystem: p.sizeSystem,
            sizes: p.sizes,
            colours: p.colours,
            lowStockThreshold: String(p.lowStockThreshold),
            status: p.status === "inactive" ? "inactive" : "active",
            images: p.images.map((i) => ({ id: i.id, url: i.url })),
          }}
        />
      </div>
    </>
  );
}
