import type { Metadata } from "next";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Decide, ReceiptNotice, Receipts } from "@/components/expenses/controls";
import { ExpensePill } from "@/components/expenses/shared";
import { PageHeader } from "@/components/inventory/layout";
import { Card, Facts } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { secondarySmall } from "@/components/workspace/styles";
import { shopTimeZone } from "@/lib/dashboard/data";
import { EXPENSE_KINDS, EXPENSE_METHODS } from "@/lib/expenses/constants";
import { getExpense, mayViewExpenses } from "@/lib/expenses/expenses";
import { formatPaise } from "@/lib/inventory/constants";
import { formatDate } from "@/lib/purchases/constants";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Expense", robots: { index: false } };

export default function ExpensePage(props: PageProps<"/w/[slug]/expenses/[id]">) {
  return (
    <Shell>
      <Detail {...props} />
    </Shell>
  );
}

async function Detail({ params, searchParams }: PageProps<"/w/[slug]/expenses/[id]">) {
  const { slug, id } = await params;
  const { ctx } = await requireWorkspace(slug);
  if (!mayViewExpenses(ctx)) forbidden();
  const [data, timeZone, sp] = await Promise.all([getExpense(ctx, id), shopTimeZone(ctx), searchParams]);
  if (!data) notFound();
  const { expense: e, history, may } = data;
  const base = `/w/${ctx.shop.slug}/expenses`;
  const time = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <>
      <PageHeader
        title={e.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {e.number} <ExpensePill status={e.status} />
          </span>
        }
        back={{ href: base, label: "Expenses" }}
        actions={
          <>
            <Decide slug={ctx.shop.slug} id={e.id} number={e.number} decide={may.decide} cancel={may.cancel} />
            {may.edit && (
              <Link href={`${base}/${e.id}/edit`} className={secondarySmall}>
                <Pencil className="size-4" aria-hidden="true" />
                Change
              </Link>
            )}
          </>
        }
      />
      {first(sp.receipt) === "failed" && <ReceiptNotice />}
      <div className="mt-6 grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <p className="text-3xl font-bold text-ink tabular-nums">{formatPaise(e.amountPaise)}</p>
          {e.statusReason && (
            <p className="mt-2 text-sm text-ink-soft">
              {e.status === "cancelled" ? "Cancelled: " : "Not approved: "}
              {e.statusReason}
            </p>
          )}
          <div className="mt-5 border-t border-line pt-5">
            <Facts
              items={[
                ["Date paid", formatDate(e.date)],
                ["Category", e.categoryName],
                ["Kind", EXPENSE_KINDS.find((k) => k.value === e.kind)?.label],
                ["Branch", e.branchName],
                ["Paid by", EXPENSE_METHODS.find((m) => m.value === e.method)?.label],
                ["Payment reference", e.reference],
                ["Paid to", e.payee],
                ["Recorded by", e.createdByName],
              ]}
            />
          </div>
          {e.description && <p className="mt-5 border-t border-line pt-5 text-sm whitespace-pre-line text-ink-soft">{e.description}</p>}
        </Card>
        <Card title="Receipts">
          <Receipts slug={ctx.shop.slug} id={e.id} receipts={e.receipts} mayEdit={may.edit} />
        </Card>
        <Card title="History" className="lg:col-span-3">
          <ol className="grid gap-3">
            {history.map((h, i) => (
              <li key={i} className="grid gap-x-4 text-sm sm:grid-cols-[12rem_minmax(0,1fr)]">
                <span className="text-muted">{time(h.at)}</span>
                <span className="text-ink-soft">
                  <span className="font-semibold text-ink">{h.action}</span> by {h.byName}
                  {h.note && <span className="block">{h.note}</span>}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </>
  );
}
