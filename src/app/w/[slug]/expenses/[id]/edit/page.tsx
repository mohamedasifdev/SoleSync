import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { ExpenseForm } from "@/components/expenses/ExpenseForm";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { getExpense, listExpenseCategories, mayApprove } from "@/lib/expenses/expenses";
import { shopToday } from "@/lib/purchases/common";
import { requireWorkspace } from "@/lib/rbac/context";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";

export const metadata: Metadata = { title: "Change expense", robots: { index: false } };

export default function EditExpensePage(props: PageProps<"/w/[slug]/expenses/[id]/edit">) {
  return (
    <Shell>
      <EditExpense {...props} />
    </Shell>
  );
}

async function EditExpense({ params }: PageProps<"/w/[slug]/expenses/[id]/edit">) {
  const { slug, id } = await params;
  const { ctx } = await requireWorkspace(slug, "expenses.manage");
  const [data, today, categories] = await Promise.all([getExpense(ctx, id), shopToday(ctx), listExpenseCategories(ctx, true)]);
  if (!data) notFound();
  if (!data.may.edit) forbidden();
  const e = data.expense;
  return (
    <>
      <PageHeader title={`Change ${e.number}`} back={{ href: `/w/${ctx.shop.slug}/expenses/${e.id}`, label: e.title }} />
      <FreshAfterSave key={e.revision}>
        <ExpenseForm
          slug={ctx.shop.slug}
          today={today}
          branches={ctx.branches.map((b) => ({ id: b.id, name: b.name }))}
          shopWide={roleSeesAllBranches(ctx.role)}
          approves={mayApprove(ctx)}
          categories={categories.filter((c) => c.status === "active" || c.id === e.categoryId)}
          edit={{ id: e.id, revision: e.revision, number: e.number, approved: e.status === "approved", values: { title: e.title, categoryId: e.categoryId, amount: String(e.amountPaise / 100), date: e.date, branchId: e.branchId, method: e.method, reference: e.reference, payee: e.payee, description: e.description } }}
        />
      </FreshAfterSave>
    </>
  );
}
