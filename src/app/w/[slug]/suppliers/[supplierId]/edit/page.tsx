import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { SupplierForm } from "@/components/purchases/SupplierForm";
import { getSupplier } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Edit supplier", robots: { index: false } };

export default function EditSupplierPage(props: PageProps<"/w/[slug]/suppliers/[supplierId]/edit">) {
  return (
    <Shell>
      <Edit {...props} />
    </Shell>
  );
}

async function Edit({ params }: PageProps<"/w/[slug]/suppliers/[supplierId]/edit">) {
  const { slug, supplierId } = await params;
  const { ctx } = await requireWorkspace(slug, "suppliers.manage");
  const supplier = await getSupplier(ctx, supplierId);
  if (!supplier) notFound();
  return (
    <>
      <PageHeader title={`Edit ${supplier.name}`} back={{ href: `/w/${ctx.shop.slug}/suppliers/${supplier.id}`, label: supplier.name }} />
      <FreshAfterSave key={supplier.id}>
        <SupplierForm slug={ctx.shop.slug} supplier={supplier} />
      </FreshAfterSave>
    </>
  );
}
