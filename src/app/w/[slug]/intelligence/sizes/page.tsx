import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { Panel } from "@/components/intelligence/parts";
import { ReportChart } from "@/components/reports/charts";
import { TableView } from "@/components/reports/pieces";
import { Swatch } from "@/components/inventory/kit";
import { cn } from "@/lib/cn";
import { sizeView, whole } from "@/lib/intelligence/views";
import type { Chart } from "@/lib/reports/types";
import Link from "next/link";

export const metadata: Metadata = { title: "Sizes and colours", robots: { index: false } };

export default function SizesPage(props: PageProps<"/w/[slug]/intelligence/sizes">) {
  return (
    <Shell>
      <Sizes {...props} />
    </Shell>
  );
}

async function Sizes(props: PageProps<"/w/[slug]/intelligence/sizes">) {
  const page = await loadIntelPage(props);
  const { slug, plan, q, sp } = page;
  const v = sizeView(plan, sp.system);
  const label = v.systems.find((s) => s.key === v.system)?.label ?? "";
  const shown = v.sizes.filter((s) => s.expected > 0 || s.stock > 0 || s.sold > 0);
  const names = plan.branches.filter((b) => !plan.branch || b.id === plan.branch.id);
  const round = (x: number) => Math.round(x * 10) / 10;
  const sum = (k: "expected" | "stock" | "sold") => shown.reduce((n, s) => n + s[k], 0) || 1;
  const heat: Chart = { id: "heat", title: "Expected demand by size and branch", note: "Pairs in 30 days", kind: "heatmap", type: "int", rowName: "Branch", columnName: "Size", rows: names.map((b) => b.name), columns: shown.map((s) => s.size), values: names.map((b) => shown.map((s) => (s.byBranch.has(b.id) ? round(s.byBranch.get(b.id)!) : null))) };
  const pace: Chart = { id: "pace", title: "Sold before and expected", note: "Pairs in 30 days", kind: "columns", type: "int", labels: shown.map((s) => `${label} ${s.size}`), ticks: shown.map((s) => s.size), series: [{ name: "Expected, next 30 days", values: shown.map((s) => round(s.expected)) }, { name: "Usual 30 days of the last 13 weeks", values: shown.map((s) => round((s.sold / 91) * 30)), previous: true }] };
  const fit: Chart = { id: "fit", title: "Do the shelves match the demand?", note: "Share of all pairs", kind: "columns", type: "pct", labels: shown.map((s) => `${label} ${s.size}`), ticks: shown.map((s) => s.size), series: [{ name: "Of expected demand", values: shown.map((s) => Math.round((s.expected / sum("expected")) * 100)) }, { name: "Of pairs in stock", values: shown.map((s) => Math.round((s.stock / sum("stock")) * 100)) }] };
  const colours = v.colours.slice(0, 10);
  const topSizes = shown.map((s) => s.size);
  const combos: Chart = { id: "combo", title: "Size and colour together", note: "Pairs expected in 30 days", kind: "heatmap", type: "int", rowName: "Colour", columnName: "Size", rows: colours.map((c) => c.colour), columns: topSizes, values: colours.map((c) => topSizes.map((s) => { const x = v.combos.find((k) => k.size === s && k.colour.toLowerCase() === c.colour.toLowerCase()); return x ? round(x.expected) : null; })) };
  const own = plan.products.filter((p) => p.sizeSystem === v.system);
  const pooled = own.filter((p) => p.sold91 < 10 && p.state !== "none").length;
  return (
    <IntelFrame page={page} tab="sizes" title="Sizes and colours" description="Which sizes and colours customers ask for, and whether they are on the shelf." hidden={v.systems.length > 1 ? { system: v.system } : undefined}>
      {v.systems.length > 1 && (
        <nav aria-label="Size system" className="flex flex-wrap gap-2">
          {v.systems.map((s) => (
            <Link key={s.key} href={`/w/${slug}/intelligence/sizes?${new URLSearchParams({ ...Object.fromEntries(Object.entries(q).filter((e): e is [string, string] => Boolean(e[1]))), system: s.key })}`} aria-current={s.key === v.system ? "true" : undefined} className={cn("inline-flex h-9 items-center rounded-full px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mint-500", s.key === v.system ? "bg-forest-900 text-white" : "bg-white text-ink-soft ring-1 ring-line hover:bg-mint-50")}>
              {s.label}
            </Link>
          ))}
        </nav>
      )}
      <p className="-mb-1 text-sm text-muted">
        {label === "Free size" ? "Free size products" : `${label} sizes`} only{v.systems.length > 1 && ", since a UK 8, an EU 8 and a child's 8 are different shoes"}.
        {pooled > 0 && ` ${pooled} of ${own.length} products sold fewer than 10 pairs in 13 weeks; their sizes lean on how sizes usually sell in their category.`}
      </p>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ReportChart chart={fit} />
        <ReportChart chart={pace} />
        <ReportChart chart={combos} />
        <ReportChart chart={heat} />
      </div>
      <TableView
        table={{
          id: "by-size", title: "By size", empty: "No sizes to show.",
          columns: [{ key: "size", label: "Size", type: "code" }, { key: "sold", label: "Sold, 13 weeks", type: "int" }, { key: "expected", label: "Expected, 30 days", type: "decimal" }, { key: "stock", label: "In stock", type: "int" }, { key: "buy", label: "Pairs to order", type: "int" }, { key: "empty", label: "Products without it", type: "int" }, { key: "there", label: "Time in stock, 13 weeks", type: "pct" }],
          rows: shown.map((s) => ({ key: s.size, cells: { size: `${label === "Free size" ? "" : `${label} `}${s.size}`, sold: s.sold, expected: round(s.expected), stock: s.stock, buy: s.buy, empty: s.empty, there: Math.round(s.there * 100) } })),
        }}
      />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <TableView
          table={{
            id: "gaps", title: "Size gaps", note: "The product is on the shelf, but not in sizes people ask for.", empty: "No product is missing a size that sells.",
            columns: [{ key: "name", label: "Product", type: "text" }, { key: "branch", label: "Branch", type: "text" }, { key: "sizes", label: "Out of stock", type: "text" }, { key: "share", label: "Of its demand", type: "pct" }],
            rows: v.gaps.slice(0, 15).map((g, i) => ({ key: String(i), href: `/w/${slug}/intelligence/products/${g.product.id}`, cells: { name: g.product.name, branch: g.branch, sizes: g.sizes.slice(0, 4).join(", ") + (g.sizes.length > 4 ? ` and ${g.sizes.length - 4} more` : ""), share: Math.round(g.share * 100) } })),
          }}
        />
        <TableView
          table={{
            id: "spare", title: "Sizes with too much stock", note: `More than ${plan.limits.overstockDays} days of expected sales.`, empty: "No size has far more stock than it sells.",
            columns: [{ key: "name", label: "Product", type: "text" }, { key: "size", label: "Size", type: "text" }, { key: "branch", label: "Branch", type: "text" }, { key: "stock", label: "In stock", type: "int" }, { key: "over", label: "Too many", type: "int" }],
            rows: v.spare.slice(0, 15).map((s, i) => ({ key: String(i), href: `/w/${slug}/intelligence/products/${s.product.id}`, cells: { name: s.product.name, size: `${s.cell.size} ${s.cell.colour}`, branch: s.branch, stock: s.cell.advice.have, over: s.over } })),
          }}
        />
      </div>
      <Panel title="Colours" note="Pairs expected in 30 days against pairs in stock.">
        {colours.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">No colours to show.</p>
        ) : (
          <ul className="grid gap-x-10 gap-y-2.5 text-sm sm:grid-cols-2">
            {colours.map((c) => (
              <li key={c.colour} className="flex items-center gap-2.5">
                <Swatch hex={c.hex} />
                <span className="min-w-0 flex-1 truncate font-medium text-ink">{c.colour}</span>
                <span className="text-muted tabular-nums">
                  <strong className="font-semibold text-ink">{whole(c.expected)}</strong> expected, {whole(c.stock)} in stock
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </IntelFrame>
  );
}
