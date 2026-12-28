import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { Thumb } from "@/components/inventory/kit";
import { Figures, More, Panel } from "@/components/intelligence/parts";
import { TableView } from "@/components/reports/pieces";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { pairs, whole } from "@/lib/intelligence/views";
import Link from "next/link";

export const metadata: Metadata = { title: "Slow stock", robots: { index: false } };

export default function SlowPage(props: PageProps<"/w/[slug]/intelligence/slow-stock">) {
  return (
    <Shell>
      <Slow {...props} />
    </Shell>
  );
}

const LEVEL = { dead: { label: "Not selling", className: "bg-critical-soft text-critical" }, slow: { label: "Selling slowly", className: "bg-warning-soft text-ink" }, watch: { label: "Keep an eye on", className: "bg-mint-50 text-ink-soft ring-1 ring-line" } } as const;

async function Slow(props: PageProps<"/w/[slug]/intelligence/slow-stock">) {
  const page = await loadIntelPage(props);
  const { slug, plan } = page;
  const list = plan.products.filter((p) => p.risk.level !== "none").sort((a, b) => b.risk.points - a.risk.points || b.stock - a.stock);
  const of = (level: string) => list.filter((p) => p.risk.level === level);
  const cost = (l: typeof list) => (plan.costs ? (l.every((p) => p.stockCost !== null) ? formatPaise(l.reduce((n, p) => n + p.stockCost!, 0)) : "Cost not known for some") : `${l.length} ${l.length === 1 ? "product" : "products"}`);
  const count = (l: typeof list) => whole(l.reduce((n, p) => n + p.stock, 0));
  const excess = plan.products.filter((p) => p.excess > 0 && p.risk.level === "none").sort((a, b) => b.excess - a.excess);
  return (
    <IntelFrame page={page} tab="slow-stock" title="Slow stock" description="Pairs that are not moving, with the signs counted for each. The score follows fixed rules; it is not a prediction and not a probability.">
      <Figures
        items={[
          { key: "dead", label: "Pairs not selling", value: count(of("dead")), note: cost(of("dead")) },
          { key: "slow", label: "Pairs selling slowly", value: count(of("slow")), note: cost(of("slow")) },
          { key: "over", label: "More than will sell soon", value: whole(excess.reduce((n, p) => n + p.excess, 0)), note: `Beyond ${plan.limits.overstockDays} days of expected sales` },
        ]}
      />
      <section aria-labelledby="stuck" className="card min-w-0 overflow-hidden">
        <h2 id="stuck" className="px-5 pt-5 pb-3 text-base font-bold text-ink sm:px-6">
          Products to look at
        </h2>
        {list.length === 0 ? (
          <p className="border-t border-line px-6 py-10 text-center text-sm text-muted">No product shows signs of standing still.</p>
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {list.slice(0, 60).map((p) => {
              const level = LEVEL[p.risk.level as keyof typeof LEVEL];
              return (
                <li key={p.id} className="flex gap-4 px-5 py-4 sm:px-6">
                  <Thumb url={p.image} alt="" size={44} />
                  <div className="grid min-w-0 flex-1 gap-x-8 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)]">
                    <div className="min-w-0">
                      <Link href={`/w/${slug}/intelligence/products/${p.id}`} className="font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                        {p.name}
                      </Link>
                      <p className="text-sm text-muted">
                        {p.article}, {pairs(p.stock)}
                        {p.stockCost !== null && `, ${formatPaise(p.stockCost)}`}
                      </p>
                      <p className="mt-1.5 flex items-center gap-2 text-xs">
                        <span className={cn("inline-flex h-6 items-center rounded-md px-2 font-semibold", level.className)}>{level.label}</span>
                        <span className="text-muted tabular-nums">{p.risk.points} of 100 points</span>
                      </p>
                    </div>
                    <ul className="grid content-start gap-1 text-sm text-ink-soft">
                      {p.risk.reasons.map((r) => (
                        <li key={r.text} className="flex justify-between gap-4">
                          <span>{r.text}</span>
                          <span className="shrink-0 text-muted tabular-nums">{r.points > 0 ? `+${r.points}` : `−${-r.points}`}</span>
                        </li>
                      ))}
                    </ul>
                    <ul className="grid content-start gap-1 text-sm font-medium text-forest-800">
                      {p.risk.actions.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <TableView
        table={{
          id: "excess", title: "Selling, but too many in stock", note: `More than ${plan.limits.overstockDays} days of expected sales, orders on their way included.`, empty: "No product has far more stock than it sells.",
          columns: [{ key: "name", label: "Product", type: "text" }, { key: "stock", label: "In stock", type: "int" }, { key: "incoming", label: "On order", type: "int" }, { key: "expected", label: "Expected, 30 days", type: "decimal" }, { key: "excess", label: "Too many", type: "int" }],
          rows: excess.slice(0, 40).map((p) => ({ key: p.id, href: `/w/${slug}/intelligence/products/${p.id}`, image: p.image, cells: { name: p.name, stock: p.stock, incoming: p.incoming, expected: Math.round((p.ranges[2]?.guess ?? 0) * 10) / 10, excess: p.excess } })),
        }}
      />
      <Panel title="How the score works" action={<More href={`/w/${slug}/reports/settings`}>Change the limits</More>}>
        <p className="max-w-3xl text-sm text-ink-soft">
          Points are added for days without a sale (from 30, {plan.limits.idleDays} and {plan.limits.deadDays} days on), stock that lasts far beyond {plan.limits.overstockDays} days, falling sales, age, discounts, returns and broken size runs. 30 points means selling slowly, 50 not selling. Points are taken off when the coming weeks sold well last year. Products newer than {plan.limits.newDays} days are not judged. SoleSync never changes a price or moves stock by itself.
        </p>
      </Panel>
    </IntelFrame>
  );
}
