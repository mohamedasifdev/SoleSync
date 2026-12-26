import type { Metadata } from "next";
import { ExpenseForm } from "@/components/expenses/ExpenseForm";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { listExpenseCategories, mayApprove } from "@/lib/expenses/expenses";
import { shopToday } from "@/lib/purchases/common";
import { requireWorkspace } from "@/lib/rbac/context";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";

export const metadata: Metadata = { title: "Record expense", robots: { index: false } };

export default function NewExpensePage(props: PageProps<"/w/[slug]/expenses/new">) {
  return (
    <Shell>
      <NewExpense {...props} />
    </Shell>
  );
}

async function NewExpense({ params }: PageProps<"/w/[slug]/expenses/new">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "expenses.manage");
  const [today, categories] = await Promise.all([shopToday(ctx), listExpenseCategories(ctx)]);
  return (
    <>
      <PageHeader title="Record expense" description="For stock or a supplier's bill, use Purchases instead, so that it is not counted twice." back={{ href: `/w/${ctx.shop.slug}/expenses`, label: "Expenses" }} />
      <FreshAfterSave>
        <ExpenseForm slug={ctx.shop.slug} today={today} branches={ctx.branches.map((b) => ({ id: b.id, name: b.name }))} shopWide={roleSeesAllBranches(ctx.role)} approves={mayApprove(ctx)} categories={categories} />
      </FreshAfterSave>
    </>
  );
}
