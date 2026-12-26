import type { Metadata } from "next";
import { Categories } from "@/components/expenses/controls";
import { expenseTabs } from "@/components/expenses/shared";
import { PageHeader, SubNav } from "@/components/inventory/layout";
import { Card } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { listExpenseCategories } from "@/lib/expenses/expenses";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Expense categories", robots: { index: false } };

export default function CategoriesPage(props: PageProps<"/w/[slug]/expenses/categories">) {
  return (
    <Shell>
      <List {...props} />
    </Shell>
  );
}

async function List({ params }: PageProps<"/w/[slug]/expenses/categories">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "expenses.approve");
  return (
    <>
      <PageHeader title="Expense categories" description="Used to group expenses in reports. A category in use is archived rather than deleted." />
      <SubNav items={expenseTabs(ctx.shop.slug, true)} current="categories" label="Expenses" />
      <Card flush className="mt-6 max-w-2xl">
        <Categories slug={ctx.shop.slug} categories={await listExpenseCategories(ctx, true)} />
      </Card>
    </>
  );
}
