import type { Metadata } from "next";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { SupplierForm } from "@/components/purchases/SupplierForm";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Add supplier", robots: { index: false } };

export default function NewSupplierPage(props: PageProps<"/w/[slug]/suppliers/new">) {
  return (
    <Shell>
      <NewSupplier {...props} />
    </Shell>
  );
}

async function NewSupplier({ params }: PageProps<"/w/[slug]/suppliers/new">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "suppliers.manage");
  return (
    <>
      <PageHeader title="Add supplier" back={{ href: `/w/${ctx.shop.slug}/suppliers`, label: "Suppliers" }} />
      <FreshAfterSave key={"new"}>
        <SupplierForm slug={ctx.shop.slug} />
      </FreshAfterSave>
    </>
  );
}
