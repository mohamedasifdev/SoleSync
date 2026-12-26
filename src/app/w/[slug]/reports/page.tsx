import type { Metadata } from "next";
import { Bookmark, ChevronRight, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { secondarySmall } from "@/components/workspace/styles";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { reportsFor, type ReportGroup } from "@/lib/reports/catalog";
import { savedReports } from "@/lib/reports/saved";

export const metadata: Metadata = { title: "Reports", robots: { index: false } };

export default function ReportsPage(props: PageProps<"/w/[slug]/reports">) {
  return (
    <Shell>
      <Reports {...props} />
    </Shell>
  );
}

const GROUPS: ReportGroup[] = ["Business", "Sales", "Stock", "Money and tax", "People and branches"];

async function Reports({ params }: PageProps<"/w/[slug]/reports">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug);
  const list = reportsFor(ctx.permissions);
  const saved = await savedReports(ctx);
  const base = `/w/${ctx.shop.slug}/reports`;
  const link = "group flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500";
  return (
    <>
      <PageHeader
        title="Reports"
        description={can(ctx, "reports.all") ? "Everything is worked out live from your bills, stock and purchase records." : can(ctx, "reports.branch") ? "Worked out live from the records of your branches." : "Your own work at the counter."}
        actions={
          can(ctx, "reports.all") ? (
            <Link href={`${base}/settings`} className={secondarySmall}>
              <SlidersHorizontal className="size-4" aria-hidden="true" />
              Stock rules
            </Link>
          ) : undefined
        }
      />
      {saved.length > 0 && (
        <section aria-labelledby="saved-title" className="mt-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="saved-title" className="text-base font-bold text-ink">
              Saved reports
            </h2>
            <Link href={`${base}/saved`} className="rounded-md text-sm font-semibold text-forest-800 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
              Rename or delete
            </Link>
          </div>
          <ul className="mt-3 flex flex-wrap gap-2">
            {saved
              .filter((s) => s.href)
              .slice(0, 12)
              .map((s) => (
                <li key={s.id}>
                  <Link href={s.href!} className={secondarySmall}>
                    <Bookmark className="size-4 text-forest-800" aria-hidden="true" />
                    {s.name}
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      )}
      <div className="mt-6 grid grid-cols-1 items-start gap-5 md:grid-cols-2">
        {GROUPS.map((g) => ({ g, items: list.filter((r) => r.group === g) }))
          .filter((x) => x.items.length)
          .map(({ g, items }) => (
            <section key={g} aria-label={g} className="card px-4 py-5 sm:px-5">
              <h2 className="px-2 text-base font-bold text-ink">{g}</h2>
              <ul className="mt-1.5 divide-y divide-line">
                {items.map((r) => (
                  <li key={r.key}>
                    <Link href={`${base}/${r.key}`} className={link}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-ink">{r.title}</span>
                        <span className="block text-sm text-muted">{r.about}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
    </>
  );
}
