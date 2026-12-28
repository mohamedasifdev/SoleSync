import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { AlertItem, Figures, More, Panel, RiskBadge, StateBadge } from "@/components/intelligence/parts";
import { ReportChart } from "@/components/reports/charts";
import { formatPaise } from "@/lib/inventory/constants";
import { ALERT_LABELS, BASIS_LABELS, listAlerts } from "@/lib/intelligence/alerts";
import { STATES, type State } from "@/lib/intelligence/engine";
import { groupForecasts } from "@/lib/intelligence/plan";
import { buyRows, cellName, outlook, pairs, rangeText, weeklyChart, whole } from "@/lib/intelligence/views";
import type { Chart } from "@/lib/reports/types";
import Link from "next/link";

export const metadata: Metadata = { title: "Retail intelligence", robots: { index: false } };

export default function OverviewPage(props: PageProps<"/w/[slug]/intelligence">) {
  return (
    <Shell>
      <Overview {...props} />
    </Shell>
  );
}

async function Overview(props: PageProps<"/w/[slug]/intelligence">) {
  const page = await loadIntelPage(props);
  const { ctx, slug, plan, q } = page;
  const w = `/w/${slug}/intelligence`;
  const keep = new URLSearchParams(Object.entries({ branch: q.branch, category: q.category, brand: q.brand }).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const to = (path: string) => `${w}/${path}${keep ? `?${keep}` : ""}`;
  const run = plan.fresh.run;
  const [shop, branch, category, alerts] = run ? await Promise.all([groupForecasts(ctx, run._id, "shop"), groupForecasts(ctx, run._id, "branch"), groupForecasts(ctx, run._id, "category"), listAlerts(ctx, { branch: q.branch, limit: 5 })]) : [[], [], [], null];
  const ahead = outlook(plan, { shop, branch, category }, q);
  const { now } = buyRows(plan);
  const buy = now.reduce((n, r) => n + r.buy, 0);
  const costKnown = plan.costs && plan.products.every((p) => p.buyCost !== null);
  const stuck = plan.products.filter((p) => p.risk.level === "dead" || p.risk.level === "slow");
  const stuckCost = plan.costs && stuck.every((p) => p.stockCost !== null) ? stuck.reduce((n, p) => n + p.stockCost!, 0) : null;
  const out = now.filter((r) => r.risk === "out" || r.risk === "high");
  const chart = run ? weeklyChart("weekly", "Pairs sold and expected", run.to, ahead) : null;
  const top = [...plan.products].filter((p) => p.ranges.length).sort((a, b) => b.ranges[2].guess - a.ranges[2].guess).slice(0, 8);
  const best: Chart = { id: "top", title: "Expected to sell most", note: "Pairs in the next 30 days", kind: "bars", type: "int", items: top.map((p) => ({ label: p.name, sub: p.article, value: Math.round(p.ranges[2].guess), href: `${w}/products/${p.id}` })) };
  const states = (Object.keys(STATES) as State[]).map((s) => ({ state: s, n: plan.products.filter((p) => p.state === s).length }));
  const test = run?.tests.shop;
  return (
    <IntelFrame page={page} tab="overview" title="Retail intelligence" description="What is likely to sell, what to order, and what to look at. Worked out from this shop's own records.">
      <Figures
        items={[
          { key: "week", label: "Likely to sell in 7 days", value: ahead.ranges.length ? pairs(ahead.ranges[0].guess) : "Not known", note: ahead.ranges.length ? `Likely ${rangeText(ahead.ranges[0])}` : ahead.missing[0], href: to("demand") },
          { key: "month", label: "Likely to sell in 30 days", value: ahead.ranges.length ? pairs(ahead.ranges[2].guess) : "Not known", note: ahead.ranges.length ? `Likely ${rangeText(ahead.ranges[2])}` : undefined, href: to("demand") },
          { key: "out", label: "Running out", value: whole(out.length), note: "Products at a branch that end before a delivery", href: to("restock") },
          { key: "buy", label: "Pairs to order now", value: whole(buy), note: costKnown ? (buy ? `About ${formatPaise(plan.products.reduce((n, p) => n + p.buyCost!, 0))} at the last cost` : undefined) : plan.costs ? "Cost not known for some" : undefined, href: to("restock") },
          { key: "stuck", label: "Pairs selling slowly or not", value: whole(stuck.reduce((n, p) => n + p.stock, 0)), note: stuckCost !== null ? `${formatPaise(stuckCost)} at cost` : `${stuck.length} products`, href: to("slow-stock") },
          { key: "alerts", label: "Open alerts", value: whole(page.alerts.open), note: `${page.alerts.high} high`, href: `${w}/alerts` },
        ]}
      />
      {chart && <ReportChart chart={{ ...chart, wide: false }} />}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <div className="grid min-w-0 grid-cols-1 gap-5">
          <Panel title="Order first" action={<More href={to("restock")}>All to order</More>}>
            {now.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">Nothing has reached its reorder point.</p>
            ) : (
              <ul className="-my-3 divide-y divide-line">
                {now.slice(0, 6).map((r) => (
                  <li key={`${r.product.id}${r.branch.id}`} className="flex items-start justify-between gap-4 py-3 text-sm">
                    <div className="min-w-0">
                      <Link href={`${w}/products/${r.product.id}`} className="font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                        {r.product.name}
                      </Link>
                      <p className="text-muted">
                        {plan.branches.length > 1 && `${r.branch.name}. `}
                        {r.cells.slice(0, 3).map((c) => cellName(r.product, c)).join(", ")}
                        {r.cells.length > 3 && ` and ${r.cells.length - 3} more`}
                      </p>
                    </div>
                    <div className="shrink-0 text-end">
                      <p className="font-bold text-ink tabular-nums">{pairs(r.buy)}</p>
                      <RiskBadge risk={r.risk} stock={r.stock} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <ReportChart chart={best} />
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-5">
          <section aria-labelledby="open-alerts" className="card min-w-0 overflow-hidden">
            <div className="flex items-baseline justify-between gap-4 px-5 pt-5 pb-3 sm:px-6">
              <h2 id="open-alerts" className="text-base font-bold text-ink">
                Alerts
              </h2>
              <More href={`${w}/alerts`}>All alerts</More>
            </div>
            {!alerts?.items.length ? (
              <p className="border-t border-line px-6 py-10 text-center text-sm text-muted">Nothing needs a look right now.</p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {alerts.items.map((a) => (
                  <AlertItem key={a.id} slug={slug} a={a} kind={ALERT_LABELS[a.type]} basis={BASIS_LABELS[a.basis]} compact />
                ))}
              </ul>
            )}
          </section>
          <Panel title="How far to trust this" action={<More href={`${w}/accuracy`}>Data and accuracy</More>}>
            {test?.enough && plan.whole ? (
              <p className="text-sm text-ink-soft">
                Tested on {run!.replays!.check} past weeks it had not seen, the 30-day forecast of the whole shop was off by <strong className="font-semibold text-ink">{whole(test.score[2].wape! * 100)}%</strong> of the pairs sold. The simple average of the last 4 weeks was off by {whole(test.base[2].wape! * 100)}%. Single products and sizes are less certain than the total.
              </p>
            ) : (
              <p className="text-sm text-ink-soft">{plan.whole ? "There are too few past weeks to test the shop forecast yet. Treat the figures as a first estimate." : "Single products and sizes are less certain than a branch as a whole. Every figure comes with the range it is likely to fall in."}</p>
            )}
            <ul className="mt-4 grid gap-2">
              {states.map((s) => (
                <li key={s.state} className="flex items-center justify-between gap-3 text-sm">
                  <StateBadge state={s.state} />
                  <span className="text-ink-soft tabular-nums">
                    {whole(s.n)} {s.n === 1 ? "product" : "products"}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </IntelFrame>
  );
}
