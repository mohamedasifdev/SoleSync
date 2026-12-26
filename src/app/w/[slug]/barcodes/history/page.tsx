import type { Metadata } from "next";
import { PrintTable } from "@/components/barcodes/PrintTable";
import { PageHeader, Pagination, SubNav, barcodeTabs } from "@/components/inventory/layout";
import { Shell, pageHref } from "@/components/purchases/Shell";
import { shopTimeZone } from "@/lib/dashboard/data";
import { labelHistory } from "@/lib/labels/jobs";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Label print history", robots: { index: false } };

export default function LabelHistoryPage(props: PageProps<"/w/[slug]/barcodes/history">) {
  return (
    <Shell>
      <History {...props} />
    </Shell>
  );
}

async function History({ params, searchParams }: PageProps<"/w/[slug]/barcodes/history">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "labels.print");
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(first((await searchParams).page)) || 1)));
  const [h, timeZone] = await Promise.all([labelHistory(ctx, page), shopTimeZone(ctx)]);
  return (
    <>
      <PageHeader title="Print history" description="Label jobs sent to the print window or saved as PDF. SoleSync cannot see whether the printer finished." />
      <SubNav label="Barcode sections" current="history" items={barcodeTabs(ctx.shop.slug, { print: true })} />
      <section aria-label="Label jobs" className="card mt-6 min-w-0 overflow-hidden [&>ul]:border-t-0">
        <PrintTable rows={h.rows} slug={ctx.shop.slug} timeZone={timeZone} />
      </section>
      <div className="mt-4">
        <Pagination page={h.page} pages={h.pages} total={h.total} noun={["job", "jobs"]} hrefFor={pageHref(`/w/${ctx.shop.slug}/barcodes/history`, {})} />
      </div>
    </>
  );
}
