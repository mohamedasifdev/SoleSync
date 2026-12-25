import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { CustomerForm } from "@/components/sales/CustomerForm";
import { requireWorkspace } from "@/lib/rbac/context";
import { customerDetail } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Edit customer", robots: { index: false } };

export default function EditCustomerPage(props: PageProps<"/w/[slug]/customers/[customerId]/edit">) {
  return (
    <Shell>
      <Content {...props} />
    </Shell>
  );
}

async function Content({ params }: PageProps<"/w/[slug]/customers/[customerId]/edit">) {
  const { slug, customerId } = await params;
  const { ctx } = await requireWorkspace(slug, "customers.manage");
  const data = await customerDetail(ctx, customerId);
  if (!data) notFound();
  const c = data.customer;
  return (
    <>
      <PageHeader back={{ href: `/w/${ctx.shop.slug}/customers/${c._id}`, label: c.name }} title="Edit customer" description="Past bills keep the details they were made with." />
      <FreshAfterSave key={`${c._id}:${c.updatedAt}`}>
        <CustomerForm slug={ctx.shop.slug} customer={{ id: c._id, name: c.name, mobile: c.mobile, email: c.email, address: c.address, gstin: c.gstin, notes: c.notes }} />
      </FreshAfterSave>
    </>
  );
}
