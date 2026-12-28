import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { ArrowRight, Shuffle } from "lucide-react";
import Link from "next/link";
import { Panel } from "@/components/intelligence/parts";
import { TableView } from "@/components/reports/pieces";
import { secondarySmall } from "@/components/workspace/styles";
import { MAX_LINK_ITEMS, transferHref } from "@/lib/intelligence/links";
import { cellName, pairs } from "@/lib/intelligence/views";
import { can } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Branch balancing", robots: { index: false } };

export default function BranchesPage(props: PageProps<"/w/[slug]/intelligence/branches">) {
  return (
    <Shell>
      <Branches {...props} />
    </Shell>
  );
}

async function Branches(props: PageProps<"/w/[slug]/intelligence/branches">) {
  // Moving stock is a matter of all branches in view, so the branch filter does not apply here.
  const page = await loadIntelPage({ params: props.params, searchParams: props.searchParams.then((sp) => ({ ...sp, branch: undefined })) });
  const { ctx, slug, plan } = page;
  const names = new Map(plan.branches.map((b) => [b.id, b.name]));
  const routes = new Map<string, { from: string; to: string; lines: { key: string; product: (typeof plan.products)[number]; name: string; v: string; quantity: number; leaves: number | null; expected: number; here: number; needs: number }[] }>();
  for (const p of plan.products)
    for (const m of p.moves) {
      const k = `${m.from}|${m.to}`;
      const r = routes.get(k) ?? { from: m.from, to: m.to, lines: [] };
      routes.set(k, r);
      const at = (b: string) => p.cells.find((c) => c.v === m.v && c.b === b)!;
      r.lines.push({ key: `${m.v}${m.to}`, product: p, name: cellName(p, m), v: m.v, quantity: m.quantity, leaves: m.leaves, expected: at(m.to).perDay * 30, here: at(m.from).stock, needs: at(m.to).advice.buy });
    }
  const list = [...routes.values()].map((r) => ({ ...r, total: r.lines.reduce((n, l) => n + l.quantity, 0) })).sort((a, b) => b.total - a.total);
  const transfer = can(ctx, "inventory.transfer");
  const table = plan.branches.map((b) => {
    const cells = plan.products.flatMap((p) => p.cells.filter((c) => c.b === b.id));
    const perDay = cells.reduce((n, c) => n + c.perDay, 0);
    const stock = cells.reduce((n, c) => n + c.advice.have, 0);
    return { key: b.id, cells: { name: b.name, sold: cells.reduce((n, c) => n + c.sold91, 0), expected: Math.round(perDay * 30), stock, lasts: perDay > 0 ? Math.round(stock / perDay) : null, out: cells.filter((c) => c.advice.risk === "out").length, buy: cells.reduce((n, c) => n + c.advice.buy, 0) } };
  });
  return (
    <IntelFrame page={page} tab="branches" title="Branch balancing" description="Pairs one branch can spare that another is about to run out of. Suggestions only: stock moves when a person makes the transfer.">
      <TableView
        table={{
          id: "compare", title: "Branches side by side", empty: "No active branch.",
          columns: [{ key: "name", label: "Branch", type: "text" }, { key: "sold", label: "Sold, 13 weeks", type: "int" }, { key: "expected", label: "Expected, 30 days", type: "int" }, { key: "stock", label: "In stock", type: "int" }, { key: "lasts", label: "Stock lasts, days", type: "int" }, { key: "out", label: "Sizes out of stock", type: "int" }, { key: "buy", label: "Pairs to order", type: "int" }],
          rows: table,
        }}
      />
      {plan.branches.length < 2 ? (
        <p className="card px-6 py-10 text-center text-sm text-muted">Moves between branches need at least two branches you can see. The shop owner sees all of them.</p>
      ) : list.length === 0 ? (
        <p className="card px-6 py-10 text-center text-sm text-muted">No branch has spare pairs that another one is short of.</p>
      ) : (
        list.map((r) => (
          <section key={`${r.from}${r.to}`} aria-label={`From ${names.get(r.from)} to ${names.get(r.to)}`} className="card min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3 sm:px-6">
              <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-ink">
                {names.get(r.from)}
                <ArrowRight className="size-4 text-muted" aria-label="to" />
                {names.get(r.to)}
                <span className="font-normal text-muted">{pairs(r.total)}</span>
              </h2>
              {transfer && (
                <Link href={transferHref(slug, { from: r.from, to: r.to, items: r.lines.map((l) => ({ variantId: l.v, quantity: l.quantity })) })} className={secondarySmall}>
                  <Shuffle className="size-4" aria-hidden="true" />
                  Prepare transfer
                </Link>
              )}
            </div>
            <ul className="divide-y divide-line border-t border-line">
              {r.lines.slice(0, 50).map((l) => (
                <li key={l.key} className="flex items-start justify-between gap-4 px-5 py-3 text-sm sm:px-6">
                  <div className="min-w-0">
                    <Link href={`/w/${slug}/intelligence/products/${l.product.id}`} className="font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                      {l.product.name}, {l.name}
                    </Link>
                    <p className="text-ink-soft">
                      {names.get(r.to)} needs {pairs(l.needs)} and expects to sell about {Math.max(1, Math.round(l.expected))} in 30 days. {names.get(r.from)} has {l.here}
                      {l.leaves === null ? " and does not expect to sell it." : `, and keeps enough for about ${l.leaves} days.`}
                    </p>
                  </div>
                  <p className="shrink-0 font-bold text-ink tabular-nums">{pairs(l.quantity)}</p>
                </li>
              ))}
            </ul>
            {r.lines.length > 50 && <p className="border-t border-line px-6 py-3 text-sm text-muted">The first 50 are shown. A transfer takes up to {MAX_LINK_ITEMS} sizes at a time.</p>}
          </section>
        ))
      )}
      <Panel title="What can be moved">
        <p className="max-w-3xl text-sm text-ink-soft">A branch gives only what it would not sell itself in the next month or more, on top of its reserve. Pairs set aside for offline counters and pairs on offline bills waiting to be recorded are never offered. Moves are looked at before buying: once a transfer is made, the pairs to order go down by themselves.</p>
      </Panel>
    </IntelFrame>
  );
}
