import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { Figures, Panel, RiskBadge } from "@/components/intelligence/parts";
import { RestockList, type RestockRow } from "@/components/intelligence/RestockList";
import { TableView } from "@/components/reports/pieces";
import { formatPaise } from "@/lib/inventory/constants";
import { buyReason, buyRows, cellName, pairs, whole } from "@/lib/intelligence/views";
import { addDays } from "@/lib/purchases/constants";
import { supplierOptions } from "@/lib/purchases/queries";
import { can } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Restock", robots: { index: false } };

export default function RestockPage(props: PageProps<"/w/[slug]/intelligence/restock">) {
  return (
    <Shell>
      <Restock {...props} />
    </Shell>
  );
}

async function Restock(props: PageProps<"/w/[slug]/intelligence/restock">) {
  const page = await loadIntelPage(props);
  const { ctx, slug, plan } = page;
  const { now, soon } = buyRows(plan);
  const order = can(ctx, "purchases.order");
  const suppliers = new Map(order || can(ctx, "suppliers.view") ? (await supplierOptions(ctx)).map((s) => [s.id, s.name]) : []);
  const rows = now.slice(0, 200).map((r): RestockRow => ({
    key: `${r.product.id}|${r.branch.id}`,
    href: `/w/${slug}/intelligence/products/${r.product.id}`,
    name: r.product.name, article: r.product.article, image: r.product.image, branchId: r.branch.id, branch: r.branch.name,
    supplierId: r.product.supplierId && suppliers.has(r.product.supplierId) ? r.product.supplierId : null, supplier: suppliers.get(r.product.supplierId ?? "") ?? "",
    risk: r.risk, buy: r.buy, stock: r.stock, incoming: r.incoming, expected: Math.round(r.expected), lasts: r.lasts, lead: r.product.lead.days,
    basic: r.product.state === "basic",
    cells: r.cells.map((c) => ({ id: c.v, name: cellName(r.product, c), hex: c.hex, buy: c.advice.buy, why: buyReason(c.advice, c.incoming, r.product.lead.days + plan.settings.coverDays) })),
  }));
  const cost = plan.costs && plan.products.every((p) => p.buyCost !== null) ? plan.products.reduce((n, p) => n + p.buyCost!, 0) : null;
  return (
    <IntelFrame page={page} tab="restock" title="Restock" description="What to order now, by size and colour. Nothing is ordered by itself: a suggestion can be opened as a purchase order for you to check.">
      <Figures
        items={[
          { key: "pairs", label: "Pairs to order", value: whole(now.reduce((n, r) => n + r.buy, 0)) },
          { key: "products", label: "Products", value: whole(new Set(now.map((r) => r.product.id)).size), note: `${now.filter((r) => r.risk === "out" || r.risk === "high").length} run out before a delivery` },
          { key: "incoming", label: "Already on order", value: whole(plan.products.reduce((n, p) => n + p.incoming, 0)), note: "Taken off what is suggested" },
          ...(plan.costs ? [{ key: "cost", label: "Estimated cost", value: cost === null ? "Not known" : formatPaise(cost), note: cost === null ? "Some products have no cost yet" : "At the last cost of each size" }] : []),
        ]}
      />
      <RestockList slug={slug} rows={rows} canOrder={order} many={plan.branches.length > 1} />
      {now.length > rows.length && <p className="text-sm text-muted">The {rows.length} most urgent are shown. Filter by category or brand to see the rest.</p>}
      <TableView
        table={{
          id: "soon", title: "Next to order", note: "Enough for now. These reach their reorder point within two weeks if they sell as expected.", empty: "Nothing else is due in the next two weeks.",
          columns: [{ key: "name", label: "Product", type: "text" }, ...(plan.branches.length > 1 ? [{ key: "branch", label: "Branch", type: "text" as const }] : []), { key: "stock", label: "In stock", type: "int" }, { key: "incoming", label: "On order", type: "int" }, { key: "expected", label: "Expected, 30 days", type: "int" }, { key: "by", label: "Order by", type: "date" }],
          rows: soon.slice(0, 50).map((r) => ({ key: `${r.product.id}|${r.branch.id}`, href: `/w/${slug}/intelligence/products/${r.product.id}`, image: r.product.image, cells: { name: r.product.name, branch: r.branch.name, stock: r.stock, incoming: r.incoming, expected: Math.round(r.expected), by: addDays(plan.today, r.orderIn!) } })),
        }}
      />
      <Panel title="How the pairs are worked out">
        <div className="grid max-w-3xl gap-2 text-sm text-ink-soft">
          <p>
            <strong className="font-semibold text-ink">Pairs to order</strong> = expected sales until the delivery and for {plan.settings.coverDays} days after it + a reserve − pairs in stock − pairs on confirmed orders. With 18 expected, 5 in reserve, 12 in stock and 3 on order, that is {pairs(8)}.
          </p>
          <p>The reserve covers how far sales have run above the forecast before, and is never below the low-stock level set for a size. Pairs likely to come back fit for sale are taken off the expected sales.</p>
          <p>A size is due once its stock and its open orders together would not last until a new delivery. Draft orders do not count. Products that hardly sell are left out, and so are those on the Slow stock page.</p>
          <p className="flex flex-wrap items-center gap-2">
            <RiskBadge risk="high" /> means the stock ends before a delivery ordered today arrives.
          </p>
        </div>
      </Panel>
    </IntelFrame>
  );
}
