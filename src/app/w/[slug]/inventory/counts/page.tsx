import { ClipboardCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { CountStatus } from "@/components/counts/status";
import { NewCount } from "@/components/counts/NewCount";
import { Empty, PageHeader, Pagination, SubNav, inventoryTabs } from "@/components/inventory/layout";
import { Shell, pageHref } from "@/components/purchases/Shell";
import { FilterForm } from "@/components/inventory/FilterForm";
import { inputClass } from "@/components/workspace/styles";
import { categoryAndBrandNames } from "@/lib/barcodes/overview";
import { cn } from "@/lib/cn";
import { listCounts } from "@/lib/counts/counts";
import { shopTimeZone } from "@/lib/dashboard/data";
import { inventoryAccess } from "@/lib/inventory/access";
import { catalogOptions } from "@/lib/inventory/catalog";
import { countFormat } from "@/lib/inventory/constants";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Stock counts", robots: { index: false } };

export default function CountsPage(props: PageProps<"/w/[slug]/inventory/counts">) {
  return (
    <Shell>
      <Counts {...props} />
    </Shell>
  );
}

async function Counts({ params, searchParams }: PageProps<"/w/[slug]/inventory/counts">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const access = inventoryAccess(ctx);
  if (!access.counts) forbidden();
  const sp = await searchParams;
  const f = { status: first(sp.status) ?? "", branch: first(sp.branch) ?? "" };
  const manage = can(ctx, "counts.manage");
  const [list, categories, options, timeZone] = await Promise.all([listCounts(ctx, { ...f, page: Number(first(sp.page)) || 1 }), manage ? categoryAndBrandNames(ctx) : [], manage ? catalogOptions(ctx) : null, shopTimeZone(ctx)]);
  const branches = ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name }));
  const base = `/w/${ctx.shop.slug}/inventory/counts`;
  const n = (v: number) => countFormat.format(v);
  const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone });
  return (
    <>
      <PageHeader
        title="Stock counts"
        description="Count what is on the shelf and compare it with SoleSync. Stock changes only when a count is approved."
        actions={manage && branches.length > 0 ? <NewCount slug={ctx.shop.slug} branches={branches} currentBranch={ctx.currentBranch?.id ?? null} categories={categories} brands={(options?.brands ?? []).map((b) => ({ value: b.id, label: b.name }))} /> : undefined}
      />
      <SubNav label="Inventory sections" current="counts" items={inventoryTabs(ctx.shop.slug, access)} />
      <FilterForm action={base} className="mt-5 flex flex-wrap gap-2">
        <select name="status" defaultValue={f.status} aria-label="Status" className={cn(inputClass, "h-10 w-auto!")}>
          <option value="">Every status</option>
          <option value="draft">Not started</option>
          <option value="in_progress">Counting</option>
          <option value="submitted">Waiting for approval</option>
          <option value="approved">Approved</option>
          <option value="cancelled">Cancelled</option>
        </select>
        {ctx.branches.length > 1 && (
          <select name="branch" defaultValue={f.branch} aria-label="Branch" className={cn(inputClass, "h-10 w-auto!")}>
            <option value="">Every branch</option>
            {ctx.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </FilterForm>
      <section aria-label="Stock counts" className="card mt-4 min-w-0 overflow-hidden">
        {list.rows.length === 0 ? (
          <Empty icon={<ClipboardCheck className="size-6" aria-hidden="true" />} title={f.status || f.branch ? "No counts match" : "No stock counts yet"}>
            {manage ? "Start one for a branch, a category or a brand, then scan the shelf." : undefined}
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((c) => (
              <li key={c.id}>
                <Link href={`${base}/${c.id}`} className="grid gap-x-4 gap-y-1 px-5 py-3.5 text-sm hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mint-500 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] sm:items-center sm:px-6">
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">
                      {c.number}, {c.scope}
                    </span>
                    <span className="block text-muted">
                      {c.branch}, {when(c.at)}, {c.by}
                    </span>
                  </span>
                  <span className="text-ink-soft tabular-nums">
                    {c.status === "submitted" || c.status === "approved" ? `${n(c.totals.counted)} counted, ${n(c.totals.missing)} missing, ${n(c.totals.excess)} extra` : ""}
                    {c.approvedBy && <span className="block text-muted">Approved by {c.approvedBy}</span>}
                  </span>
                  <span className="justify-self-start">
                    <CountStatus status={c.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="mt-4">
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["count", "counts"]} hrefFor={pageHref(base, f)} />
      </div>
    </>
  );
}
