import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { Pagination } from "@/components/inventory/layout";
import { pageHref } from "@/components/purchases/Shell";
import { Panel } from "@/components/intelligence/parts";
import { ReportChart } from "@/components/reports/charts";
import { TableView } from "@/components/reports/pieces";
import { groupForecasts, type ProductPlan } from "@/lib/intelligence/plan";
import { guessText, outlook, rangeText, stateLabel, weeklyChart } from "@/lib/intelligence/views";
import type { Chart } from "@/lib/reports/types";
import Link from "next/link";

export const metadata: Metadata = { title: "Demand forecast", robots: { index: false } };

export default function DemandPage(props: PageProps<"/w/[slug]/intelligence/demand">) {
  return (
    <Shell>
      <Demand {...props} />
    </Shell>
  );
}

const PER_PAGE = 30;
const SORTS = { next: "Expected to sell most", rising: "Rising fastest", falling: "Falling fastest", name: "Name" } as const;

async function Demand(props: PageProps<"/w/[slug]/intelligence/demand">) {
  const page = await loadIntelPage(props);
  const { ctx, slug, plan, q, sp, choices } = page;
  const base = `/w/${slug}/intelligence/demand`;
  const run = plan.fresh.run;
  const [shop, branch, category] = run ? await Promise.all([groupForecasts(ctx, run._id, "shop"), groupForecasts(ctx, run._id, "branch"), groupForecasts(ctx, run._id, "category")]) : [[], [], []];
  const sort = (sp.sort && sp.sort in SORTS ? sp.sort : "next") as keyof typeof SORTS;
  const order: Record<keyof typeof SORTS, (a: ProductPlan, b: ProductPlan) => number> = {
    next: (a, b) => (b.ranges[2]?.guess ?? -1) - (a.ranges[2]?.guess ?? -1),
    rising: (a, b) => (b.change ?? -9) - (a.change ?? -9),
    falling: (a, b) => (a.change ?? 9) - (b.change ?? 9),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  const list = [...plan.products].sort(order[sort]);
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const at = Math.min(pages, Math.max(1, Math.floor(Number(sp.page) || 1)));
  const ahead = outlook(plan, { shop, branch, category }, q.q ? { ...q, product: "search" } : q);
  const chart = run ? weeklyChart("weekly", "Pairs sold and expected", run.to, ahead) : null;
  const add = (key: (p: (typeof list)[number]) => string) => {
    const m = new Map<string, number>();
    for (const p of plan.products) if (p.ranges.length) m.set(key(p), (m.get(key(p)) ?? 0) + p.ranges[2].guess);
    return [...m].map(([label, v]) => ({ label, value: Math.round(v) })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  };
  const byCategory: Chart = { id: "cat", title: "By category", note: "Pairs expected in 30 days", kind: "bars", type: "int", items: add((p) => p.category).slice(0, 8) };
  const byBranch: Chart = {
    id: "branch", title: "By branch", note: "Pairs expected in 30 days", kind: "bars", type: "int",
    items: plan.branches.filter((b) => !plan.branch || b.id === plan.branch.id).map((b) => ({ label: b.name, value: Math.round(plan.products.reduce((n, p) => n + p.cells.reduce((m, c) => m + (c.b === b.id ? c.perDay * 30 : 0), 0), 0)) })).sort((a, b) => b.value - a.value),
  };
  const query = { ...q, sort: sort === "next" ? undefined : sort };
  return (
    <IntelFrame page={page} tab="demand" title="Demand forecast" description="Pairs customers are likely to ask for, with the range they should fall in four times out of five.">
      {chart && <ReportChart chart={{ ...chart, wide: false }} />}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ReportChart chart={byCategory} />
        <ReportChart chart={byBranch} />
      </div>
      <nav aria-label="Order of the list" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="text-muted">Sort by</span>
        {Object.entries(SORTS).map(([k, label]) => (
          <Link key={k} href={pageHref(base, { ...query, sort: k === "next" ? undefined : k })(1)} aria-current={k === sort ? "true" : undefined} className="font-semibold text-forest-800 underline-offset-4 hover:underline aria-[current]:text-ink aria-[current]:underline">
            {label}
          </Link>
        ))}
      </nav>
      <TableView
        table={{
          id: "products",
          title: "Products",
          note: "Open a product to see its sizes, branches and how the figure was made.",
          empty: q.q || q.category || q.brand ? "No product matches." : "There are no products yet.",
          columns: [
            { key: "name", label: "Product", type: "text" },
            { key: "article", label: "Article", type: "code" },
            { key: "sold", label: "Sold in 4 weeks", type: "int" },
            { key: "d7", label: "Next 7 days", type: "decimal" },
            { key: "d15", label: "Next 15 days", type: "decimal" },
            { key: "d30", label: "Next 30 days", type: "decimal" },
            { key: "range", label: "Likely range, 30 days", type: "code" },
            { key: "change", label: "Pace against before", type: "code" },
            { key: "state", label: "Kind of answer", type: "code" },
          ],
          rows: list.slice((at - 1) * PER_PAGE, at * PER_PAGE).map((p) => ({
            key: p.id,
            href: `/w/${slug}/intelligence/products/${p.id}`,
            image: p.image,
            cells: { name: p.name, article: p.article, sold: p.sold28, d7: p.ranges[0] ? guessText(p.ranges[0].guess) : null, d15: p.ranges[1] ? guessText(p.ranges[1].guess) : null, d30: p.ranges[2] ? guessText(p.ranges[2].guess) : null, range: p.ranges[2] ? rangeText(p.ranges[2]) : null, change: p.change === null ? "Steady" : `${Math.round(Math.abs(p.change) * 100)}% ${p.change > 0 ? "more" : "less"}`, state: stateLabel(p.state) },
          })),
        }}
      />
      <Pagination page={at} pages={pages} total={list.length} noun={["product", "products"]} hrefFor={pageHref(base, query)} />
      {plan.unknown > 0 && <p className="text-sm text-muted">{plan.unknown} new {plan.unknown === 1 ? "product joins" : "products join"} with the next calculation.</p>}
      <Panel title="What is counted as demand">
        <p className="max-w-3xl text-sm text-ink-soft">
          Pairs on recorded bills, less cancelled bills and pairs handed back in an exchange. A pair returned for money was still asked for, so it stays, and is taken into account when working out what to buy. Days on which a size was out of stock are left out instead of counting as no demand. {choices.categories.length === 0 && "Give products a category, and new ones can be estimated from similar products."}
        </p>
      </Panel>
    </IntelFrame>
  );
}
