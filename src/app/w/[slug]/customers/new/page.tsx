import type { Metadata } from "next";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { CustomerForm } from "@/components/sales/CustomerForm";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Add customer", robots: { index: false } };

export default function NewCustomerPage(props: PageProps<"/w/[slug]/customers/new">) {
  return (
    <Shell>
      <Content {...props} />
    </Shell>
  );
}

async function Content({ params }: PageProps<"/w/[slug]/customers/new">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "customers.manage");
  return (
    <>
      <PageHeader back={{ href: `/w/${ctx.shop.slug}/customers`, label: "Customers" }} title="Add customer" />
      <FreshAfterSave>
        <CustomerForm slug={ctx.shop.slug} />
      </FreshAfterSave>
    </>
  );
}
