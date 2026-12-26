import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { CountSheet } from "@/components/counts/CountSheet";
import { CountStatus } from "@/components/counts/status";
import { PageHeader } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { countDetail } from "@/lib/counts/counts";
import { shopTimeZone } from "@/lib/dashboard/data";
import { inventoryAccess } from "@/lib/inventory/access";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Stock count", robots: { index: false } };

export default function CountPage(props: PageProps<"/w/[slug]/inventory/counts/[countId]">) {
  return (
    <Shell>
      <Count {...props} />
    </Shell>
  );
}

async function Count({ params }: PageProps<"/w/[slug]/inventory/counts/[countId]">) {
  const { slug, countId } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  if (!inventoryAccess(ctx).counts) forbidden();
  const [count, timeZone] = await Promise.all([countDetail(ctx, countId), shopTimeZone(ctx)]);
  if (!count) notFound();
  const here = ctx.branches.some((b) => b.id === count.branchId && b.status === "active");
  const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
  return (
    <>
      <PageHeader
        title={`${count.number}, ${count.scope}`}
        back={{ href: `/w/${ctx.shop.slug}/inventory/counts`, label: "Stock counts" }}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <CountStatus status={count.status} />
            <span>
              {count.branch}, started {when(count.at)} by {count.by}
            </span>
          </span>
        }
      />
      {count.note && <p className="mt-3 text-sm text-ink-soft">{count.note}</p>}
      <CountSheet key={count.id} slug={ctx.shop.slug} count={count} can={{ manage: here && can(ctx, "counts.manage"), approve: here && can(ctx, "counts.approve") }} />
      <section aria-labelledby="count-history" className="card mt-5 p-5 sm:p-6">
        <h2 id="count-history" className="text-base font-bold text-ink">
          History
        </h2>
        <ol className="mt-3 grid gap-2 text-sm">
          {count.history.map((h, i) => (
            <li key={i}>
              <span className="font-semibold text-ink">{h.action}</span>
              <span className="text-muted">
                {" "}
                by {h.by || "Unknown"}, <time dateTime={h.at}>{when(h.at)}</time>
              </span>
              {h.note && <span className="block text-ink-soft">{h.note}</span>}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
