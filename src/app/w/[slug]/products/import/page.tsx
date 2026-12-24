import type { Metadata } from "next";
import { Suspense } from "react";
import { ImportWizard } from "@/components/inventory/ImportWizard";
import { PageHeader, PageSkeleton, SubNav, productTabs } from "@/components/inventory/layout";
import { Container } from "@/components/ui/Container";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Import products", robots: { index: false } };

export default function ImportPage({ params }: PageProps<"/w/[slug]/products/import">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={3} />}>
          <Import params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Import({ params }: Pick<PageProps<"/w/[slug]/products/import">, "params">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.import");
  return (
    <>
      <PageHeader title="Import products" description="Bring your catalogue and opening stock in from a spreadsheet saved as CSV." />
      <SubNav label="Products sections" current="import" items={productTabs(ctx.shop.slug, { catalog: can(ctx, "products.manage"), importing: true })} />
      <div className="mt-6">
        <ImportWizard slug={ctx.shop.slug} />
      </div>
    </>
  );
}
