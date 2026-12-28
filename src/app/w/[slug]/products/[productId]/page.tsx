import type { Metadata } from "next";
import { CheckCircle2, History, ImageIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Gallery } from "@/components/inventory/Gallery";
import { StockBadge } from "@/components/inventory/kit";
import { PageHeader, PageSkeleton } from "@/components/inventory/layout";
import { MovementTable } from "@/components/inventory/MovementTable";
import { ProductActions } from "@/components/inventory/ProductActions";
import { StockPanel } from "@/components/inventory/StockPanel";
import { VariantList } from "@/components/inventory/VariantList";
import { Container } from "@/components/ui/Container";
import { KeepPictures } from "@/components/visual/KeepPictures";
import { secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { shopTimeZone } from "@/lib/dashboard/data";
import { GENDERS, countFormat, formatPaise, sizeSystemLabel } from "@/lib/inventory/constants";
import { getProduct, stockSummary } from "@/lib/inventory/products";
import { recentMovements } from "@/lib/inventory/stock";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";
import { Types } from "mongoose";

export const metadata: Metadata = { title: "Product", robots: { index: false } };

export default function ProductPage({ params, searchParams }: PageProps<"/w/[slug]/products/[productId]">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={5} />}>
          <ProductDetail params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </main>
  );
}

async function ProductDetail({ params, searchParams }: Pick<PageProps<"/w/[slug]/products/[productId]">, "params" | "searchParams">) {
  const { slug, productId } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const saved = first((await searchParams).saved) === "1";
  const p = await getProduct(ctx, productId);
  if (!p) notFound();
  const branchIds = p.scope.branches.map((b) => new Types.ObjectId(b.id));
  const [movements, timeZone] = await Promise.all([recentMovements(ctx, branchIds, 8, new Types.ObjectId(p.id)), shopTimeZone(ctx)]);
  const summary = stockSummary(p);
  const manage = can(ctx, "products.manage");
  const costs = can(ctx, "inventory.costs");
  const adjustable = can(ctx, "inventory.manage") ? ctx.branches.filter((b) => b.status === "active").map((b) => b.id) : [];
  const base = `/w/${ctx.shop.slug}`;
  const margin = p.purchasePrice !== null && p.sellingPrice > 0 ? Math.round(((p.sellingPrice - p.purchasePrice) / p.sellingPrice) * 1000) / 10 : null;

  return (
    <>
      {saved && (
        <p role="status" className="mb-5 flex items-center gap-2 rounded-2xl bg-mint-100 px-4 py-3 text-sm font-medium text-forest-800">
          <CheckCircle2 className="size-4" aria-hidden="true" />
          Product saved.
        </p>
      )}
      <PageHeader
        back={{ href: `${base}/products`, label: "Products" }}
        title={p.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Article {p.articleNumber}</span>
            {p.brand && <span>{p.brand}</span>}
            {p.category && <span>{[p.category, p.subcategory].filter(Boolean).join(" / ")}</span>}
            <StatusChip status={p.status} />
          </span>
        }
        actions={
          <>
            {p.images.length > 0 && can(ctx, "visual.search") && (
              <Link href={`${base}/visual-search?product=${p.id}`} className={secondarySmall}>
                <ImageIcon className="size-4" aria-hidden="true" />
                Find similar
              </Link>
            )}
            {manage && <ProductActions slug={ctx.shop.slug} productId={p.id} name={p.name} articleNumber={p.articleNumber} status={p.status} hasHistory={p.hasHistory} />}
          </>
        }
      />

      {p.status === "archived" && (
        <p className="mt-5 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning ring-1 ring-warning/30">
          This product is archived: it is hidden from the product list and cannot be sold. Its stock and history are kept.
        </p>
      )}

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="grid min-w-0 grid-cols-1 content-start gap-5">
          <Gallery images={p.images} name={p.name} />
          {p.images.length > 0 && p.status === "active" && can(ctx, "intelligence.manage") && <KeepPictures slug={ctx.shop.slug} productId={p.id} />}
          <section aria-labelledby="facts-title" className="card p-5">
            <h2 id="facts-title" className="sr-only">
              Details
            </h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <Fact label="Selling price" value={<span className="text-lg font-bold">{formatPaise(p.sellingPrice)}</span>} />
              <Fact label="MRP" value={formatPaise(p.mrp)} />
              {costs && <Fact label="Purchase price" value={formatPaise(p.purchasePrice)} />}
              {costs && <Fact label="Margin" value={margin === null ? "—" : `${formatPaise(p.sellingPrice - (p.purchasePrice ?? 0))} (${margin}%)`} />}
              <Fact label="GST" value={`${p.gstRate}%`} />
              <Fact label="HSN" value={p.hsnCode || "Not set"} />
              <Fact label="For" value={GENDERS.find((g) => g.value === p.gender)?.label ?? p.gender} />
              <Fact label="Material" value={p.material || "Not set"} />
              <Fact label="Sizes" value={p.sizeSystem === "free" ? "Free size" : `${sizeSystemLabel(p.sizeSystem)}, ${p.sizes.length}`} />
              <Fact label="Colours" value={String(p.colours.length)} />
            </dl>
            {p.description && <p className="mt-4 border-t border-line pt-4 text-sm whitespace-pre-line text-ink-soft">{p.description}</p>}
          </section>
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-5">
          <section aria-label="Stock summary" className="card grid grid-cols-3 divide-x divide-line overflow-hidden">
            <Stat label={`Pairs, ${p.scope.label.toLowerCase() === "all branches" ? "all branches" : p.scope.label}`} value={countFormat.format(summary.total)} />
            <Stat label="Sizes low" value={String(summary.low)} badge={summary.low > 0 ? <StockBadge state="low" label="Low" /> : null} />
            <Stat label="Sizes sold out" value={String(summary.out)} badge={summary.out > 0 ? <StockBadge state="out" label="Out" /> : null} />
          </section>

          <StockPanel
            slug={ctx.shop.slug}
            productId={p.id}
            productStatus={p.status}
            sizes={p.sizes}
            colours={p.colours}
            variants={p.variants}
            branches={p.scope.branches.map((b) => ({ id: b.id, name: b.name, status: b.status }))}
            adjustable={adjustable}
            defaultThreshold={p.lowStockThreshold}
            canTransfer={can(ctx, "inventory.transfer")}
          />

          <section aria-labelledby="variants-title" className="card min-w-0 p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="variants-title" className="text-base font-bold text-ink">
                Sizes and colours
              </h2>
              <p className="text-xs text-muted">{p.variants.length} items. Scan or type any of these codes to find the item.</p>
            </div>
            <VariantList slug={ctx.shop.slug} product={{ id: p.id, name: p.name, articleNumber: p.articleNumber }} codes={{ manage: can(ctx, "barcodes.manage"), print: can(ctx, "labels.print") }} variants={p.variants} images={p.images} productPrice={p.sellingPrice} productCost={p.purchasePrice} canEdit={manage && p.status !== "archived"} showCost={costs} />
          </section>

          <section aria-labelledby="history-title" className="card min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-3 sm:px-6">
              <h2 id="history-title" className="text-base font-bold text-ink">
                Recent stock history
              </h2>
              <Link href={`${base}/inventory/movements?product=${p.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-forest-800 hover:underline">
                <History className="size-4" aria-hidden="true" />
                Full history
              </Link>
            </div>
            <div className="border-t border-line">
              <MovementTable rows={movements} timeZone={timeZone} slug={ctx.shop.slug} showProduct={false} compact empty="No stock has been recorded for this product yet." />
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-semibold break-words text-ink tabular-nums">{value}</dd>
    </div>
  );
}

function Stat({ label, value, badge }: { label: string; value: string; badge?: React.ReactNode }) {
  return (
    <div className="min-w-0 p-4 sm:p-5">
      <p className="truncate text-xs text-muted sm:text-sm">{label}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold text-ink tabular-nums">
        {value}
        {badge}
      </p>
    </div>
  );
}

function StatusChip({ status }: { status: "active" | "inactive" | "archived" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1",
        status === "active" && "bg-mint-50 text-forest-800 ring-mint-200",
        status === "inactive" && "bg-warning-soft text-warning ring-warning/30",
        status === "archived" && "bg-white text-muted ring-line",
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {{ active: "Active", inactive: "Inactive", archived: "Archived" }[status]}
    </span>
  );
}
