import type { Metadata } from "next";
import { Bookmark } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { SavedActions } from "@/components/reports/actions";
import { requireWorkspace } from "@/lib/rbac/context";
import { isDay, PERIODS, rangeLabel } from "@/lib/reports/period";
import { savedReports, type SavedRow } from "@/lib/reports/saved";

export const metadata: Metadata = { title: "Saved reports", robots: { index: false } };

export default function SavedPage(props: PageProps<"/w/[slug]/reports/saved">) {
  return (
    <Shell>
      <Saved {...props} />
    </Shell>
  );
}

async function Saved({ params }: PageProps<"/w/[slug]/reports/saved">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug);
  const rows = await savedReports(ctx);
  const branch = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const about = (r: SavedRow) => [r.title, isDay(r.from) && isDay(r.to) ? rangeLabel(r) : PERIODS.find((p) => p.value === r.period)?.label, branch.get(r.branchId)].filter(Boolean).join(", ");
  return (
    <>
      <PageHeader title="Saved reports" description="Filters you have kept. Only you see them." back={{ href: `/w/${ctx.shop.slug}/reports`, label: "Reports" }} />
      <section aria-label="Saved reports" className="card mt-6 max-w-3xl px-5 sm:px-6">
        {rows.length === 0 ? (
          <Empty icon={<Bookmark className="size-5" aria-hidden="true" />} title="Nothing saved yet">
            Open a report, set its filters, then choose Save.
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  {r.href ? (
                    <Link href={r.href} className="text-sm font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                      {r.name}
                    </Link>
                  ) : (
                    <span className="text-sm font-semibold text-muted">{r.name}</span>
                  )}
                  <span className="block text-sm text-muted">{r.href ? about(r) : "You no longer have permission to open this report."}</span>
                </span>
                <SavedActions slug={ctx.shop.slug} id={r.id} name={r.name} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
