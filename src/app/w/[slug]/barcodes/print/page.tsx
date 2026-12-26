import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LabelStudio } from "@/components/barcodes/LabelStudio";
import { PageHeader, SubNav, barcodeTabs } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { secondarySmall } from "@/components/workspace/styles";
import { jobLines, labelItems, listTemplates, type LabelItems } from "@/lib/labels/jobs";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { documentLogoUrl } from "@/lib/receipts/logo";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Print labels", robots: { index: false } };

export default function PrintLabelsPage(props: PageProps<"/w/[slug]/barcodes/print">) {
  return (
    <Shell>
      <PrintLabels {...props} />
    </Shell>
  );
}

const ID = /^[a-f0-9]{24}$/i;

async function PrintLabels({ params, searchParams }: PageProps<"/w/[slug]/barcodes/print">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "labels.print");
  const sp = await searchParams;
  const from = first(sp.from);
  const id = first(sp.id) ?? "";
  const ids = (first(sp.ids) ?? "").split(",").filter((x) => ID.test(x)).slice(0, 50);
  const jobId = first(sp.job) ?? "";
  const branch = ctx.branches.find((b) => b.id === first(sp.branch) && b.status === "active") ?? ctx.currentBranch;

  // null: the items chosen on the list page, which only the browser knows.
  let initial: LabelItems | null = null;
  const job = jobId ? await jobLines(ctx, jobId) : null;
  if (jobId && !job) notFound();
  if (job) initial = await labelItems(ctx, { kind: "selection", ids: [...job.copies.keys()] }, branch?.id);
  else if (ids.length) initial = await labelItems(ctx, { kind: "selection", ids }, branch?.id);
  else if (from === "stock") initial = await labelItems(ctx, { kind: "stock" }, branch?.id);
  else if ((from === "product" || from === "receipt") && ID.test(id)) {
    initial = await labelItems(ctx, { kind: from, id }, branch?.id);
    if (!initial) notFound();
  }
  const templates = await listTemplates(ctx);
  const base = `/w/${ctx.shop.slug}/barcodes/print`;
  return (
    <>
      <PageHeader
        title="Print labels"
        description="For label printers and A4 sticker sheets."
        actions={
          <>
            {ctx.branches
              .filter((b) => b.status === "active")
              .slice(0, 4)
              .map((b) => (
                <Link key={b.id} href={`${base}?from=stock&branch=${b.id}`} className={secondarySmall}>
                  Stock at {b.name}
                </Link>
              ))}
            <Link href={`/w/${ctx.shop.slug}/barcodes/items`} className={secondarySmall}>
              Choose items
            </Link>
          </>
        }
      />
      <SubNav label="Barcode sections" current="print" items={barcodeTabs(ctx.shop.slug, { print: true })} />
      <LabelStudio
        key={`${from}|${id}|${ids.join()}|${jobId}|${branch?.id}`}
        slug={ctx.shop.slug}
        branchId={branch?.id ?? null}
        initial={initial}
        startCopies={job ? Object.fromEntries(job.copies) : undefined}
        start={job ? { design: job.design, sheet: job.sheet } : undefined}
        templates={templates}
        logoUrl={documentLogoUrl(ctx.shop.logoUrl)}
        canSave={can(ctx, "labels.templates")}
      />
    </>
  );
}
