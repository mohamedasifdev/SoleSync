import type { Metadata } from "next";
import { Download, LayoutGrid, List, PackageOpen, Plus, Search, Upload } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { FilterForm } from "@/components/inventory/FilterForm";
import { StockBadge, Swatch, Thumb } from "@/components/inventory/kit";
import { Empty, PageHeader, PageSkeleton, Pagination, SubNav, productTabs } from "@/components/inventory/layout";
import { Container } from "@/components/ui/Container";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { catalogOptions } from "@/lib/inventory/catalog";
import { GENDERS, countFormat, formatPaise, sizeSystemLabel } from "@/lib/inventory/constants";
import { SORTS, listProducts, type ProductRow } from "@/lib/inventory/products";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Products", robots: { index: false } };

export default function ProductsPage({ params, searchParams }: PageProps<"/w/[slug]/products">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton />}>
          <Products params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </main>
  );
}

const STOCK_FILTERS = [
  { value: "", label: "Any stock" },
  { value: "in", label: "In stock" },
  { value: "low", label: "Low stock" },
  { value: "out", label: "Out of stock" },
];
const STATUS_FILTERS = [
  { value: "", label: "Not archived" },
  { value: "active", label: "Active only" },
  { value: "inactive", label: "Inactive only" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All, including archived" },
];

async function Products({ params, searchParams }: Pick<PageProps<"/w/[slug]/products">, "params" | "searchParams">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const sp = await searchParams;
  const f = {
    q: first(sp.q) ?? "",
    category: first(sp.category) ?? "",
    brand: first(sp.brand) ?? "",
    gender: first(sp.gender) ?? "",
    status: first(sp.status) ?? "",
    stock: first(sp.stock) ?? "",
    sort: first(sp.sort) ?? "",
    branch: first(sp.branch) ?? "",
    view: first(sp.view) === "grid" ? "grid" : "table",
  };
  const [list, options] = await Promise.all([
    listProducts(ctx, { ...f, status: f.status || "current", page: Number(first(sp.page) ?? 1) || 1 }),
    catalogOptions(ctx),
  ]);
  const base = `/w/${ctx.shop.slug}/products`;
  const manage = can(ctx, "products.manage");
  const costs = can(ctx, "inventory.costs");
  const filtered = Boolean(f.q || f.category || f.brand || f.gender || f.stock || (f.status && f.status !== "current"));
  const query = (over: Record<string, string | number>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, ...over })) if (v !== "" && !(k === "view" && v === "table") && !(k === "page" && String(v) === "1")) q.set(k, String(v));
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <>
      <PageHeader
        title="Products"
        description={
          <>
            Your footwear catalogue with stock for <span className="font-semibold text-ink-soft">{list.scope.label.toLowerCase() === "all branches" ? "all branches" : list.scope.label}</span>.
          </>
        }
        actions={
          <>
            {can(ctx, "inventory.export") && (
              <a href={`/api/w/${ctx.shop.slug}/inventory/export?type=products`} className={secondarySmall} download>
                <Download className="size-4" aria-hidden="true" />
                Export CSV
              </a>
            )}
            {can(ctx, "inventory.import") && (
              <Link href={`${base}/import`} className={secondarySmall}>
                <Upload className="size-4" aria-hidden="true" />
                Import
              </Link>
            )}
            {manage && (
              <Link href={`${base}/new`} className={primarySmall}>
                <Plus className="size-4" aria-hidden="true" />
                Add product
              </Link>
            )}
          </>
        }
      />
      <SubNav label="Products sections" current="products" items={productTabs(ctx.shop.slug, { catalog: manage, importing: can(ctx, "inventory.import") })} />

      <FilterForm action={base} className="card mt-5 p-3 sm:p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <div className="relative col-span-2 sm:col-span-3 lg:col-span-2">
            <label htmlFor="q" className="sr-only">
              Search products
            </label>
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input id="q" name="q" type="search" defaultValue={f.q} placeholder="Name, article, SKU or barcode" className={cn(inputClass, "ps-10")} />
          </div>
          <Select name="category" label="Category" value={f.category} options={[{ value: "", label: "All categories" }, ...options.categories.flatMap((c) => [{ value: c.id, label: c.name }, ...c.subcategories.map((s) => ({ value: s.id, label: `${c.name} / ${s.name}` }))])]} />
          <Select name="brand" label="Brand" value={f.brand} options={[{ value: "", label: "All brands" }, ...options.brands.map((b) => ({ value: b.id, label: b.name }))]} />
          <Select name="gender" label="For" value={f.gender} options={[{ value: "", label: "All genders" }, ...GENDERS]} />
          <Select name="stock" label="Stock" value={f.stock} options={STOCK_FILTERS} />
          <Select name="status" label="Status" value={f.status} options={STATUS_FILTERS} />
          {list.scope.branches.length > 1 && (
            <Select name="branch" label="Branch" value={f.branch} options={[{ value: "", label: "All branches" }, ...list.scope.branches.map((b) => ({ value: b.id, label: `Stock at ${b.name}` }))]} />
          )}
          <Select name="sort" label="Sort" value={f.sort} options={Object.entries(SORTS).map(([value, s]) => ({ value: value === "updated" ? "" : value, label: s.label }))} />
          <input type="hidden" name="view" value={f.view === "grid" ? "grid" : ""} />
          <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
            <button type="submit" className={cn(primarySmall, "h-11 flex-1")}>
              Search
            </button>
            {filtered && (
              <Link href={f.view === "grid" ? `${base}?view=grid` : base} className={cn(secondarySmall, "h-11")}>
                Clear
              </Link>
            )}
          </div>
        </div>
      </FilterForm>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted" aria-live="polite">
          {list.total === 0 ? "No products" : `${countFormat.format(list.total)} ${list.total === 1 ? "product" : "products"}`}
          {filtered && " match your filters"}
        </p>
        <div className="flex rounded-full bg-white p-1 ring-1 ring-line" role="group" aria-label="Layout">
          <Link href={query({ view: "table", page: list.page })} aria-current={f.view === "table" ? "true" : undefined} className={viewBtn(f.view === "table")}>
            <List className="size-4" aria-hidden="true" />
            Table
          </Link>
          <Link href={query({ view: "grid", page: list.page })} aria-current={f.view === "grid" ? "true" : undefined} className={viewBtn(f.view === "grid")}>
            <LayoutGrid className="size-4" aria-hidden="true" />
            Grid
          </Link>
        </div>
      </div>

      {list.total === 0 ? (
        <div className="card mt-3">
          {filtered ? (
            <Empty icon={<Search className="size-5" aria-hidden="true" />} title="No products match these filters" action={<Link href={base} className={secondarySmall}>Clear filters</Link>}>
              Try a shorter search, or check the spelling of the article number.
            </Empty>
          ) : (
            <Empty
              icon={<PackageOpen className="size-5" aria-hidden="true" />}
              title="No products yet"
              action={
                manage && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Link href={`${base}/new`} className={primarySmall}>
                      <Plus className="size-4" aria-hidden="true" />
                      Add your first product
                    </Link>
                    {can(ctx, "inventory.import") && (
                      <Link href={`${base}/import`} className={secondarySmall}>
                        Import from a spreadsheet
                      </Link>
                    )}
                  </div>
                )
              }
            >
              {manage ? "Add a style with its sizes and colours, or import your catalogue from a CSV file." : "The shop owner has not added products yet."}
            </Empty>
          )}
        </div>
      ) : f.view === "grid" ? (
        <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {list.rows.map((p) => (
            <ProductCard key={p.id} p={p} href={`${base}/${p.id}`} />
          ))}
        </ul>
      ) : (
        <div className="card mt-3 overflow-hidden">
          <ul className="divide-y divide-line md:hidden">
            {list.rows.map((p) => (
              <li key={p.id}>
                <Link href={`${base}/${p.id}`} className="flex gap-3 p-4 hover:bg-mint-50/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mint-500">
                  <Thumb url={p.image} alt="" size={56} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-ink">{p.name}</p>
                    <p className="text-xs text-muted">
                      {p.articleNumber}
                      {p.brand && `, ${p.brand}`}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink tabular-nums">{formatPaise(p.sellingPrice)}</span>
                      <ProductStock p={p} />
                      {p.status !== "active" && <StatusText status={p.status} />}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <div className="relative hidden overflow-x-auto md:block">
            <table className="w-full min-w-[52rem] text-sm">
              <caption className="sr-only">Products with category, sizes and colours, price, stock and status</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-3 ps-5 pe-3 font-medium">
                    Product
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Category
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Sizes and colours
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Price
                  </th>
                  {costs && (
                    <th scope="col" className="px-3 py-3 text-right font-medium">
                      Cost
                    </th>
                  )}
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Stock
                  </th>
                  <th scope="col" className="py-3 ps-3 pe-5 font-medium">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((p) => (
                  <tr key={p.id} className="border-b border-line/70 last:border-0 hover:bg-mint-50/50">
                    <th scope="row" className="py-3 ps-5 pe-3 text-left font-normal">
                      <div className="flex items-center gap-3">
                        <Thumb url={p.image} alt="" size={44} />
                        <div className="min-w-0">
                          <Link href={`${base}/${p.id}`} className="font-semibold text-ink hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                            {p.name}
                          </Link>
                          <p className="text-xs text-muted">
                            {p.articleNumber}
                            {p.brand && `, ${p.brand}`}
                          </p>
                        </div>
                      </div>
                    </th>
                    <td className="px-3 py-3 text-ink-soft">{p.category || <span className="text-muted">None</span>}</td>
                    <td className="px-3 py-3">
                      <Variants p={p} />
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span className="font-semibold text-ink">{formatPaise(p.sellingPrice)}</span>
                      {p.mrp !== p.sellingPrice && <span className="block text-xs text-muted">MRP {formatPaise(p.mrp)}</span>}
                    </td>
                    {costs && <td className="px-3 py-3 text-right text-ink-soft tabular-nums">{formatPaise(p.purchasePrice)}</td>}
                    <td className="px-3 py-3 text-right">
                      <span className="block font-semibold text-ink tabular-nums">{countFormat.format(p.stock.total)}</span>
                      <span className="mt-0.5 inline-block">
                        <ProductStock p={p} compact />
                      </span>
                    </td>
                    <td className="py-3 ps-3 pe-5">
                      <StatusText status={p.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-5">
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["product", "products"]} hrefFor={(page) => query({ page })} />
      </div>
    </>
  );
}

const viewBtn = (on: boolean) =>
  cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-mint-500", on ? "bg-forest-900 text-white" : "text-ink-soft hover:bg-mint-50");

function Select({ name, label, value, options }: { name: string; label: string; value: string; options: readonly { value: string; label: string }[] }) {
  return (
    <div>
      <label htmlFor={`f-${name}`} className="sr-only">
        {label}
      </label>
      <select id={`f-${name}`} name={name} defaultValue={value} className={cn(inputClass, "pe-8")}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function Variants({ p }: { p: ProductRow }) {
  const range = p.sizes.length > 1 ? `${p.sizes[0]}–${p.sizes.at(-1)}` : p.sizes[0];
  return (
    <div className="flex items-center gap-2">
      <span className="flex -space-x-1" aria-hidden="true">
        {p.colours.slice(0, 5).map((c) => (
          <Swatch key={c.name} hex={c.hex} className="ring-2 ring-white" />
        ))}
      </span>
      <span className="text-ink-soft">
        {p.colours.length} {p.colours.length === 1 ? "colour" : "colours"}, {p.sizeSystem === "free" ? "free size" : `${sizeSystemLabel(p.sizeSystem)} ${range}`}
      </span>
      <span className="sr-only">: {p.colours.map((c) => c.name).join(", ")}</span>
    </div>
  );
}

function ProductStock({ p, compact }: { p: ProductRow; compact?: boolean }) {
  if (p.variantCount === 0) return <span className="text-xs text-muted">No active sizes</span>;
  if (p.stock.total <= 0) return <StockBadge state="out" />;
  if (p.stock.lowSizes > 0) return <StockBadge state="low" label={compact ? `${p.stock.lowSizes} low` : `${p.stock.lowSizes} ${p.stock.lowSizes === 1 ? "size" : "sizes"} low`} />;
  if (p.stock.outSizes > 0) return <StockBadge state="ok" label={compact ? `${p.stock.outSizes} sold out` : `${p.stock.outSizes} ${p.stock.outSizes === 1 ? "size" : "sizes"} sold out`} />;
  return compact ? null : <StockBadge state="ok" />;
}

function StatusText({ status }: { status: ProductRow["status"] }) {
  const style = { active: "text-forest-800", inactive: "text-warning", archived: "text-muted" }[status];
  return <span className={cn("text-xs font-semibold", style)}>{{ active: "Active", inactive: "Inactive", archived: "Archived" }[status]}</span>;
}

function ProductCard({ p, href }: { p: ProductRow; href: string }) {
  return (
    <li className="card overflow-hidden">
      <Link href={href} className="group block focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mint-500">
        <div className="relative aspect-square bg-mint-50">
          <Thumb url={p.image} alt="" size={320} className="size-full! rounded-none ring-0" />
        </div>
        <div className="p-3 sm:p-4">
          <p className="truncate font-semibold text-ink group-hover:underline">{p.name}</p>
          <p className="truncate text-xs text-muted">
            {p.articleNumber}
            {p.brand && `, ${p.brand}`}
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-bold text-ink tabular-nums">{formatPaise(p.sellingPrice)}</span>
            <span className="text-xs text-muted tabular-nums">{countFormat.format(p.stock.total)} pairs</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <ProductStock p={p} compact />
            {p.status !== "active" && <StatusText status={p.status} />}
          </div>
        </div>
      </Link>
    </li>
  );
}
