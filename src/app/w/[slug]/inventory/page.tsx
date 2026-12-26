import type { Metadata } from "next";
import { ArrowLeftRight, Boxes, Download, History, PackageOpen, Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { FilterForm } from "@/components/inventory/FilterForm";
import { StockBadge } from "@/components/inventory/kit";
import { Empty, PageHeader, PageSkeleton, SubNav, inventoryTabs } from "@/components/inventory/layout";
import { MovementTable } from "@/components/inventory/MovementTable";
import { Container } from "@/components/ui/Container";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { inventoryAccess } from "@/lib/inventory/access";
import { shopTimeZone } from "@/lib/dashboard/data";
import { countFormat, formatPaise } from "@/lib/inventory/constants";
import { inventoryOverview, recentMovements } from "@/lib/inventory/stock";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Inventory", robots: { index: false } };

export default function InventoryPage({ params, searchParams }: PageProps<"/w/[slug]/inventory">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={5} />}>
          <Overview params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Overview({ params, searchParams }: Pick<PageProps<"/w/[slug]/inventory">, "params" | "searchParams">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const branch = first((await searchParams).branch) ?? "";
  const o = await inventoryOverview(ctx, branch);
  const [movements, timeZone] = await Promise.all([recentMovements(ctx, o.scope.branchIds, 8), shopTimeZone(ctx)]);
  const base = `/w/${ctx.shop.slug}`;
  const transfers = can(ctx, "inventory.transfer");
  const scopeText = o.scope.selected === "all" ? (o.scope.label === "All branches" ? "all branches" : o.scope.label.toLowerCase() === "your branches" ? "your branches" : o.scope.label) : o.scope.label;

  const metrics: { label: string; value: string; note?: string }[] = [
    { label: "Products", value: countFormat.format(o.products), note: "Active and inactive" },
    { label: "Sizes and colours", value: countFormat.format(o.activeVariants), note: "Active items" },
    { label: "Pairs in stock", value: countFormat.format(o.pairs) },
    { label: "Low-stock sizes", value: countFormat.format(o.lowCount), note: "At or below alert level" },
    { label: "Out-of-stock items", value: countFormat.format(o.outVariants), note: "No pairs in view" },
  ];
  if (o.value) {
    metrics.push({ label: "Stock value at cost", value: formatPaise(o.value.cost, { round: true }) }, { label: "Stock value at selling price", value: formatPaise(o.value.retail, { round: true }) });
  }

  return (
    <>
      <PageHeader
        title="Inventory"
        description={<>Stock across sizes and colours for {scopeText}, from your stock records.</>}
        actions={
          <>
            {can(ctx, "inventory.export") && (
              <a href={`/api/w/${ctx.shop.slug}/inventory/export?type=inventory${o.scope.selected !== "all" ? `&branch=${o.scope.selected}` : ""}`} download className={secondarySmall}>
                <Download className="size-4" aria-hidden="true" />
                Export stock
              </a>
            )}
            {transfers && o.scope.branches.filter((b) => b.status === "active").length > 1 && (
              <Link href={`${base}/inventory/transfers`} className={primarySmall}>
                <ArrowLeftRight className="size-4" aria-hidden="true" />
                Transfer stock
              </Link>
            )}
          </>
        }
      />
      <SubNav label="Inventory sections" current="overview" items={inventoryTabs(ctx.shop.slug, inventoryAccess(ctx))} />

      {o.scope.branches.length > 1 && (
        <FilterForm action={`${base}/inventory`} className="mt-5 flex items-center gap-2">
          <label htmlFor="inv-branch" className="text-sm font-semibold text-ink">
            Show
          </label>
          <select id="inv-branch" name="branch" defaultValue={o.scope.selected === "all" ? "" : o.scope.selected} className={cn(inputClass, "h-10 w-full max-w-xs pe-8")}>
            <option value="">{ctx.role === "owner" ? "All branches" : "All my branches"}</option>
            {o.scope.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.status === "inactive" ? " (inactive)" : ""}
              </option>
            ))}
          </select>
          <noscript>
            <button type="submit" className={secondarySmall}>
              Apply
            </button>
          </noscript>
        </FilterForm>
      )}

      {o.products === 0 ? (
        <div className="card mt-6">
          <Empty
            icon={<PackageOpen className="size-5" aria-hidden="true" />}
            title="No products yet"
            action={
              can(ctx, "products.manage") && (
                <Link href={`${base}/products/new`} className={primarySmall}>
                  <Plus className="size-4" aria-hidden="true" />
                  Add a product
                </Link>
              )
            }
          >
            Stock figures start once products are added with their sizes and colours.
          </Empty>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5">
          <section aria-labelledby="inv-metrics" className="card overflow-hidden">
            <h2 id="inv-metrics" className="sr-only">
              Inventory figures
            </h2>
            <dl className="flex flex-wrap">
              {metrics.map((m) => (
                <div key={m.label} className="-ms-px -mt-px min-w-0 grow basis-1/2 border-s border-t border-line px-5 py-4 sm:basis-1/3 sm:px-6 lg:basis-0">
                  <dt className="min-h-10 text-sm text-muted">{m.label}</dt>
                  <dd className="mt-1 text-2xl font-bold text-ink tabular-nums">{m.value}</dd>
                  {m.note && <dd className="text-xs text-muted">{m.note}</dd>}
                </div>
              ))}
            </dl>
            {o.value && <p className="border-t border-line bg-mint-50/60 px-5 py-2.5 text-xs text-ink-soft sm:px-6">Stock value uses each size&apos;s own price where one is set, otherwise the product price. Visible to the shop owner only.</p>}
          </section>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <section aria-labelledby="alerts-title" className="card min-w-0 overflow-hidden lg:col-span-2 lg:self-start">
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-3 sm:px-6">
                <h2 id="alerts-title" className="text-base font-bold text-ink">
                  Needs restocking
                </h2>
                <Link href={`${base}/products?stock=low${o.scope.selected !== "all" ? `&branch=${o.scope.selected}` : ""}`} className="text-sm font-semibold text-forest-800 hover:underline">
                  Low-stock products
                </Link>
              </div>
              {o.alerts.length === 0 ? (
                <p className="border-t border-line px-5 py-8 text-center text-sm text-muted sm:px-6">Nothing is at or below its alert level.</p>
              ) : (
                <div className="relative overflow-x-auto border-t border-line">
                  <table className="w-full min-w-[36rem] text-sm">
                    <caption className="sr-only">Sizes at or below their alert level, emptiest first</caption>
                    <thead>
                      <tr className="border-b border-line text-left text-xs text-muted">
                        <th scope="col" className="py-2.5 ps-5 pe-3 font-medium sm:ps-6">
                          Product
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-medium">
                          Colour, size
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-medium">
                          Branch
                        </th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">
                          Pairs
                        </th>
                        <th scope="col" className="py-2.5 ps-3 pe-5 font-medium sm:pe-6">
                          State
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {o.alerts.map((a, i) => (
                        <tr key={i} className="border-b border-line/70 last:border-0">
                          <td className="py-2.5 ps-5 pe-3 sm:ps-6">
                            <Link href={`${base}/products/${a.productId}`} className="font-semibold text-ink hover:underline">
                              {a.productName}
                            </Link>
                            <span className="block text-xs text-muted">{a.articleNumber}</span>
                          </td>
                          <td className="px-3 py-2.5 text-ink-soft">
                            {a.colour}, {a.size}
                          </td>
                          <td className="px-3 py-2.5 text-ink-soft">{a.branch}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-ink tabular-nums">
                            {a.quantity}
                            <span className="block text-[11px] font-normal text-muted">alert at {a.threshold}</span>
                          </td>
                          <td className="py-2.5 ps-3 pe-5 sm:pe-6">
                            <StockBadge state={a.quantity <= 0 ? "out" : "low"} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="grid min-w-0 grid-cols-1 content-start gap-5">
              {o.scope.branchIds.length > 1 && <Bars id="by-branch" title="Pairs by branch" rows={o.byBranch.map((b) => ({ label: b.name, value: b.pairs }))} empty="No stock yet." />}
              <Bars id="by-category" title="Pairs by category" rows={o.byCategory.map((c) => ({ label: c.name, value: c.pairs }))} empty="No stock yet." />
            </div>
          </div>

          <section aria-labelledby="moves-title" className="card min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-3 sm:px-6">
              <h2 id="moves-title" className="text-base font-bold text-ink">
                Recent stock changes
              </h2>
              <Link href={`${base}/inventory/movements`} className="inline-flex items-center gap-1 text-sm font-semibold text-forest-800 hover:underline">
                <History className="size-4" aria-hidden="true" />
                Stock history
              </Link>
            </div>
            <div className="border-t border-line">
              <MovementTable rows={movements} timeZone={timeZone} slug={ctx.shop.slug} empty="No stock has been recorded yet." />
            </div>
          </section>
        </div>
      )}
    </>
  );
}

/** One series, so one hue and no legend; the values are printed, so the bars never carry meaning alone. */
function Bars({ id, title, rows, empty }: { id: string; title: string; rows: { label: string; value: number }[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const total = rows.reduce((s, r) => s + r.value, 0);
  return (
    <section aria-labelledby={id} className="card min-w-0 p-5 sm:p-6">
      <h2 id={id} className="flex items-center gap-2 text-base font-bold text-ink">
        <Boxes className="size-4 text-forest-700" aria-hidden="true" />
        {title}
      </h2>
      {total === 0 ? (
        <p className="mt-3 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.slice(0, 8).map((r) => (
            <li key={r.label} className="text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-ink-soft">{r.label}</span>
                <span className="shrink-0 font-semibold text-ink tabular-nums">
                  {countFormat.format(r.value)}
                  <span className="ms-1 text-xs font-normal text-muted">{Math.round((r.value / total) * 100)}%</span>
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-mint-50" aria-hidden="true">
                <div className="h-2 rounded-e-[4px] rounded-s-full bg-chart" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
