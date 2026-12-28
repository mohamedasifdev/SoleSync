import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { Figures, Panel } from "@/components/intelligence/parts";
import { ReportChart } from "@/components/reports/charts";
import { TableView } from "@/components/reports/pieces";
import { loadReturns } from "@/lib/intelligence/returns";
import { systemText, whole } from "@/lib/intelligence/views";
import { formatDate } from "@/lib/purchases/constants";

export const metadata: Metadata = { title: "Returns and exchanges", robots: { index: false } };

export default function ReturnsPage(props: PageProps<"/w/[slug]/intelligence/returns">) {
  return (
    <Shell>
      <Returns {...props} />
    </Shell>
  );
}

async function Returns(props: PageProps<"/w/[slug]/intelligence/returns">) {
  const page = await loadIntelPage(props);
  const { ctx, slug, plan, q } = page;
  const r = await loadReturns(ctx, q);
  const ids = q.q ? new Set(plan.products.map((p) => p.id)) : null;
  const products = r.products.filter((p) => !ids || ids.has(p.id));
  const pct = (x: number | null) => (x === null ? "Not known" : `${Math.round(x * 1000) / 10}%`);
  const system = (s: string) => (s === "free" || s === "custom" ? "" : `${systemText(s)} `);
  return (
    <IntelFrame page={page} tab="returns" title="Returns and exchanges" description="What comes back, why, and where it stands out. Counted from the records of a year; nothing here is a prediction.">
      <Figures
        items={[
          { key: "rate", label: "Pairs that came back", value: pct(r.rate), note: `Of ${whole(r.sold)} sold since ${formatDate(r.from)}` },
          { key: "returned", label: "Returned", value: whole(r.returned), note: "For money or credit" },
          { key: "exchanged", label: "Exchanged", value: whole(r.exchanged), note: "For another pair" },
          { key: "high", label: "Products that stand out", value: whole(products.filter((p) => p.high).length), note: "Clearly above the usual rate" },
        ]}
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ReportChart chart={{ id: "reasons", title: "Reasons given", note: "Pairs, returns and exchanges", kind: "bars", type: "int", items: r.reasons.map((x) => ({ label: x.label, value: x.pairs })) }} />
        <TableView
          table={{
            id: "branches", title: "By branch", empty: "No branch to show.",
            columns: [{ key: "name", label: "Branch", type: "text" }, { key: "sold", label: "Sold", type: "int" }, { key: "back", label: "Came back", type: "int" }, { key: "rate", label: "Share", type: "pct" }, { key: "note", label: "Against the others", type: "text" }],
            rows: r.branches.map((b) => ({ key: b.id, cells: { name: b.name, sold: b.sold, back: b.back, rate: b.rate === null ? null : Math.round(b.rate * 1000) / 10, note: b.high ? "Clearly higher" : "Usual" } })),
          }}
        />
      </div>
      <TableView
        table={{
          id: "products", title: "Products", note: "Those that stand out come first. A few returns of a product that sold little are not enough to stand out.", empty: "Nothing came back in this time.",
          columns: [{ key: "name", label: "Product", type: "text" }, { key: "sold", label: "Sold", type: "int" }, { key: "returned", label: "Returned", type: "int" }, { key: "exchanged", label: "Exchanged", type: "int" }, { key: "rate", label: "Share", type: "pct" }, { key: "size", label: "For size", type: "int" }, { key: "colour", label: "For colour", type: "int" }, { key: "quality", label: "For quality", type: "int" }, { key: "note", label: "What the records suggest", type: "text" }],
          rows: products.slice(0, 60).map((p) => ({
            key: p.id, href: `/w/${slug}/intelligence/products/${p.id}`, image: p.image,
            cells: { name: p.name, sold: p.sold, returned: p.returned, exchanged: p.exchanged, rate: Math.round(p.rate * 1000) / 10, size: p.size, colour: p.colour, quality: p.quality, note: [p.high ? "Comes back more than usual" : "", p.fit === "small" ? `May run small: ${p.up} of ${p.up + p.down} took a larger size` : p.fit === "large" ? `May run large: ${p.down} of ${p.up + p.down} took a smaller size` : "", p.quality >= 3 && p.quality * 2 >= p.returned + p.exchanged ? "Mostly quality: ask the supplier" : ""].filter(Boolean).join(". ") || null },
          })),
        }}
      />
      <TableView
        table={{
          id: "swaps", title: "Size exchanges", note: "The same shoe taken in another size.", empty: "No size was exchanged for another in this time.",
          columns: [{ key: "from", label: "Brought back", type: "code" }, { key: "to", label: "Taken instead", type: "code" }, { key: "pairs", label: "Pairs", type: "int" }],
          rows: r.swaps.slice(0, 20).map((s, i) => ({ key: String(i), cells: { from: `${system(s.system)}${s.from}`, to: `${system(s.system)}${s.to}`, pairs: s.pairs } })),
        }}
      />
      <Panel title="How to read this">
        <div className="grid max-w-3xl gap-2 text-sm text-ink-soft">
          <p>A product stands out when at least 3 pairs came back and its share is clearly above the shop&rsquo;s, even allowing for chance. The records show that something differs, not what caused it.</p>
          <p>SoleSync does not forecast returns: a single product has too few of them to learn from. It looks at products, sizes and branches, never at customers, and it does not decide on any refund.</p>
        </div>
      </Panel>
    </IntelFrame>
  );
}
