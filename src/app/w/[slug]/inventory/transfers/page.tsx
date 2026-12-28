import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { Suspense } from "react";
import { PageHeader, PageSkeleton, SubNav, inventoryTabs } from "@/components/inventory/layout";
import { TransferForm } from "@/components/inventory/TransferForm";
import { Container } from "@/components/ui/Container";
import { cn } from "@/lib/cn";
import { inventoryAccess } from "@/lib/inventory/access";
import { shopTimeZone } from "@/lib/dashboard/data";
import { listTransfers, suggestedLines } from "@/lib/inventory/stock";
import { parseItems } from "@/lib/intelligence/links";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";
import { Product } from "@/models/Product";

export const metadata: Metadata = { title: "Stock transfers", robots: { index: false } };

export default function TransfersPage({ params, searchParams }: PageProps<"/w/[slug]/inventory/transfers">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={4} />}>
          <Transfers params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Transfers({ params, searchParams }: Pick<PageProps<"/w/[slug]/inventory/transfers">, "params" | "searchParams">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const canTransfer = can(ctx, "inventory.transfer");
  // Owners make transfers; managers see the ones that involve their branches.
  if (!canTransfer && !can(ctx, "inventory.manage")) forbidden();
  const sp = await searchParams;
  const productId = first(sp.product);
  const [rows, timeZone, product] = await Promise.all([
    listTransfers(ctx),
    shopTimeZone(ctx),
    productId && /^[a-f0-9]{24}$/i.test(productId) ? Product.findOne({ _id: productId, shopId: ctx.shop.id }).select("articleNumber").lean() : null,
  ]);
  const active = ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name }));
  // A move suggested by Retail Intelligence. It only fills in the form; the pairs free to move are read again here and when it is saved.
  const [from, to] = [first(sp.from), first(sp.to)].map((id) => active.find((b) => b.id === id)?.id);
  const wanted = canTransfer && from && to && from !== to ? parseItems(first(sp.items)) : [];
  const lines = wanted.length ? await suggestedLines(ctx, from!, wanted) : [];
  const suggested = lines.length ? { from: from!, to: to!, lines } : null;
  const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });

  return (
    <>
      <PageHeader
        title="Stock transfers"
        description={canTransfer ? "Move pairs from one branch to another. Both branches' stock and history update together, or not at all." : "Transfers to and from your branches."}
      />
      <SubNav label="Inventory sections" current="transfers" items={inventoryTabs(ctx.shop.slug, inventoryAccess(ctx))} />

      <div className={cn("mt-6 grid grid-cols-1 gap-5", canTransfer && "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
        {canTransfer &&
          (active.length < 2 ? (
            <section className="card p-5 sm:p-6">
              <h2 className="text-base font-bold text-ink">New transfer</h2>
              <p className="mt-1 text-sm text-muted">Transfers need at least two active branches. Add a branch from the Branches page.</p>
            </section>
          ) : (
            <div className="grid min-w-0 content-start gap-3">
              {suggested && <p className="rounded-2xl bg-mint-100 px-5 py-3.5 text-sm text-ink">Filled in from the branch suggestions. Check the pairs before you confirm; nothing has been moved yet.</p>}
              <TransferForm key={first(sp.items) ?? ""} slug={ctx.shop.slug} branches={active} initialQuery={product?.articleNumber} defaultFrom={ctx.currentBranch?.id ?? null} suggested={suggested} />
            </div>
          ))}

        <section aria-labelledby="tr-list" className="card min-w-0 self-start overflow-hidden">
          <h2 id="tr-list" className="px-5 pt-5 pb-3 text-base font-bold text-ink sm:px-6">
            Recent transfers
          </h2>
          {rows.length === 0 ? (
            <p className="border-t border-line px-5 py-8 text-center text-sm text-muted sm:px-6">No transfers yet.</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {rows.map((t) => (
                <li key={t.id}>
                  <details className="group px-5 py-3 sm:px-6">
                    <summary className="flex cursor-pointer list-none items-start justify-between gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-mint-500 [&::-webkit-details-marker]:hidden">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">
                          {t.number}: {t.from} to {t.to}
                        </p>
                        <p className="text-xs text-muted">
                          <time dateTime={t.at}>{when(t.at)}</time>, {t.by || "Unknown"}, {t.items} {t.items === 1 ? "item" : "items"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-semibold text-ink tabular-nums">
                          {t.pairs} {t.pairs === 1 ? "pair" : "pairs"}
                        </p>
                        <p className={cn("text-xs font-semibold", t.status === "completed" ? "text-forest-700" : t.status === "failed" ? "text-critical" : "text-warning")}>
                          {{ completed: "Completed", failed: "Not made", pending: "Saving" }[t.status]}
                        </p>
                      </div>
                    </summary>
                    <div className="mt-3 text-sm">
                      {t.failure && <p className="mb-2 text-critical">{t.failure}</p>}
                      {t.note && <p className="mb-2 text-ink-soft">Note: {t.note}</p>}
                      <ul className="space-y-1 text-ink-soft">
                        {t.lines.map((l, i) => (
                          <li key={i} className="flex justify-between gap-3">
                            <span>
                              {l.articleNumber} {l.productName}: {l.colour}, {l.size}
                            </span>
                            <span className="font-semibold text-ink tabular-nums">{l.quantity}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
