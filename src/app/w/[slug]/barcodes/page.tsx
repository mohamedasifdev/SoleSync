import { AlertTriangle, Printer } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { FindItem } from "@/components/barcodes/FindItem";
import { GenerateMissing } from "@/components/barcodes/GenerateMissing";
import { PrintTable } from "@/components/barcodes/PrintTable";
import { Swatch } from "@/components/inventory/kit";
import { PageHeader, SubNav, barcodeTabs } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { requireBarcodes } from "@/lib/barcodes/access";
import { barcodeOverview, categoryAndBrandNames } from "@/lib/barcodes/overview";
import { cn } from "@/lib/cn";
import { shopTimeZone } from "@/lib/dashboard/data";
import { catalogOptions } from "@/lib/inventory/catalog";
import { countFormat } from "@/lib/inventory/constants";
import { labelHistory } from "@/lib/labels/jobs";

export const metadata: Metadata = { title: "Barcodes & labels", robots: { index: false } };

export default function BarcodesPage(props: PageProps<"/w/[slug]/barcodes">) {
  return (
    <Shell>
      <Overview {...props} />
    </Shell>
  );
}

async function Overview({ params }: PageProps<"/w/[slug]/barcodes">) {
  const { slug } = await params;
  const { ctx, access } = await requireBarcodes(slug);
  const [o, categories, options, history, timeZone] = await Promise.all([barcodeOverview(ctx), access.manage ? categoryAndBrandNames(ctx) : [], access.manage ? catalogOptions(ctx) : null, access.print ? labelHistory(ctx, 1, 5) : null, shopTimeZone(ctx)]);
  const base = `/w/${ctx.shop.slug}/barcodes`;
  const n = (v: number) => countFormat.format(v);
  const covered = o.total ? Math.floor((o.withBarcode / o.total) * 100) : 0;
  const stats: { label: string; value: number; href: string; warn?: boolean }[] = [
    { label: "Without a barcode", value: o.without, href: `${base}/items?have=none`, warn: o.without > 0 },
    { label: "With a shop barcode", value: o.internal, href: `${base}/items?have=internal` },
    { label: "With a manufacturer barcode", value: o.manufacturer, href: `${base}/items?have=manufacturer` },
    { label: "Barcode conflicts", value: o.conflicts, href: `${base}/items?have=conflict`, warn: o.conflicts > 0 },
  ];
  return (
    <>
      <PageHeader
        title="Barcodes & labels"
        description="A barcode for every size and colour, and the labels to put it on the box."
        actions={
          access.print ? (
            <Link href={`${base}/print`} className={primarySmall}>
              <Printer className="size-4" aria-hidden="true" />
              Print labels
            </Link>
          ) : undefined
        }
      />
      <SubNav label="Barcode sections" current="overview" items={barcodeTabs(ctx.shop.slug, access)} />

      <section aria-label="Barcode coverage" className="card mt-6 grid grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)]">
        <div className="flex flex-col justify-center bg-forest-900 p-5 text-white sm:p-6">
          <p className="text-sm text-mint-200">Items on sale with a barcode</p>
          <p className="mt-1 text-4xl font-bold tabular-nums">
            {n(o.withBarcode)} <span className="text-lg font-semibold text-mint-200">of {n(o.total)}</span>
          </p>
          <div aria-hidden="true" className="mt-4 h-2 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-mint-400" style={{ width: `${covered}%` }} />
          </div>
        </div>
        <ul className="grid grid-cols-2">
          {stats.map((s, i) => (
            <li key={s.label} className={cn("border-line", i > 1 && "border-t", i % 2 === 1 && "border-s")}>
              <Link href={s.href} className="block h-full p-4 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mint-500 sm:p-5">
                <span className="text-sm text-muted">{s.label}</span>
                <span className={cn("mt-1 flex items-center gap-2 text-2xl font-bold tabular-nums", s.warn ? "text-warning" : "text-ink")}>
                  {n(s.value)}
                  {s.warn && <AlertTriangle className="size-4" aria-hidden="true" />}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-5 grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <div className="grid min-w-0 grid-cols-1 gap-5">
          {ctx.currentBranch && <FindItem slug={ctx.shop.slug} branchId={ctx.currentBranch.id} can={access} />}
          {access.manage && <GenerateMissing slug={ctx.shop.slug} missing={o.anyMissing} categories={categories} brands={(options?.brands ?? []).map((b) => ({ value: b.id, label: b.name }))} />}
        </div>
        <section aria-labelledby="recent-title" className="card min-w-0 overflow-hidden">
          <h2 id="recent-title" className="px-5 pt-5 pb-3 text-base font-bold text-ink sm:px-6">
            Newest shop barcodes
          </h2>
          {o.recent.length === 0 ? (
            <p className="border-t border-line px-5 py-8 text-center text-sm text-muted sm:px-6">None yet. {access.manage ? "Create them for your products on this page." : "The shop owner creates them."}</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {o.recent.map((r) => (
                <li key={r.id}>
                  <Link href={`/w/${ctx.shop.slug}/products/${r.productId}`} className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mint-500 sm:px-6">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink">{r.product}</span>
                      <span className="flex items-center gap-1.5 text-muted">
                        <Swatch hex={r.colourHex} />
                        {r.colour}, size {r.size}
                      </span>
                    </span>
                    <span className="font-mono font-semibold text-ink">{r.code}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {history && (
        <section aria-labelledby="prints-title" className="card mt-5 min-w-0 overflow-hidden">
          <div className="flex items-baseline justify-between gap-3 px-5 pt-5 pb-3 sm:px-6">
            <h2 id="prints-title" className="text-base font-bold text-ink">
              Latest label prints
            </h2>
            {history.total > 5 && (
              <Link href={`${base}/history`} className="text-sm font-semibold text-forest-800 hover:underline">
                All {n(history.total)}
              </Link>
            )}
          </div>
          <PrintTable rows={history.rows} slug={ctx.shop.slug} timeZone={timeZone} />
        </section>
      )}
    </>
  );
}
