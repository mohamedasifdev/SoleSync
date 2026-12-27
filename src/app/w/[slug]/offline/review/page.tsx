import type { Metadata } from "next";
import { CheckCircle2, Clock3 } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader, Pagination, SubNav } from "@/components/inventory/layout";
import { ReviewActions } from "@/components/offline/ReviewActions";
import { ToneBadge } from "@/components/offline/parts";
import { offlineTabs } from "@/components/offline/tabs";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { when } from "@/components/sales/shared";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { listOperations, waitingReviews, type ReviewRow } from "@/lib/offline/review";
import { reasonLabel } from "@/lib/offline/shared";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { payLabel } from "@/lib/sales/constants";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Offline bills", robots: { index: false } };

const STATUSES = [
  { value: "review", label: "Need a decision" },
  { value: "synced", label: "Recorded" },
  { value: "closed", label: "Closed without a sale" },
  { value: "all", label: "All" },
] as const;

export default function OfflineReviewPage(props: PageProps<"/w/[slug]/offline/review">) {
  return (
    <Shell>
      <Review {...props} />
    </Shell>
  );
}

async function Review({ params, searchParams }: PageProps<"/w/[slug]/offline/review">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const { ctx } = await requireWorkspace(slug, "billing.operate");
  const q = first(query.q) ?? "";
  const reviewer = can(ctx, "offline.review");
  const status = STATUSES.find((s) => s.value === first(query.status))?.value ?? (reviewer && !q ? "review" : "all");
  const [list, waiting] = await Promise.all([listOperations(ctx, { q, status: status === "all" ? undefined : status, page: Number(first(query.page)) }), waitingReviews(ctx)]);
  const base = `/w/${ctx.shop.slug}/offline/review`;
  const zone = await shopTimeZone(ctx);
  return (
    <>
      <PageHeader title="Offline billing" description={reviewer ? "Bills made without internet that could not be recorded by themselves. The customer has paid, so each one needs a decision." : "What became of the bills you made without internet."} />
      <SubNav label="Offline billing sections" current="review" items={offlineTabs(ctx.shop.slug, { review: waiting, canReview: reviewer, owner: can(ctx, "offline.manage") })} />
      <Filters action={base} q={q} placeholder="Reference or bill number" selects={[{ name: "status", label: "Status", value: status, options: STATUSES }]} />
      <div className="mt-5 grid gap-4">
        {list.rows.length === 0 ? (
          <div className="card">
            <Empty icon={<CheckCircle2 className="size-5" aria-hidden="true" />} title={status === "review" ? "Nothing needs a decision" : "No offline bill matches"}>
              {status === "review" ? "Offline bills that cannot be recorded by themselves appear here." : undefined}
            </Empty>
          </div>
        ) : (
          list.rows.map((r) => <Bill key={r.id} r={r} slug={ctx.shop.slug} zone={zone} owner={ctx.role === "owner"} />)
        )}
      </div>
      <div className="mt-5">
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["bill", "bills"]} hrefFor={pageHref(base, { q, status })} />
      </div>
    </>
  );
}

const STATUS = { review: ["bad", "Needs a decision"], received: ["wait", "Being recorded"], synced: ["good", "Recorded"], closed: ["bad", "Closed without a sale"] } as const;
const HISTORY: Record<string, string> = { received: "Received", "sent to review": "Sent to review", recorded: "Recorded", accepted: "Accepted", closed: "Closed", note: "Note" };

function Bill({ r, slug, zone, owner }: { r: ReviewRow; slug: string; zone: string; owner: boolean }) {
  const [tone, label] = STATUS[r.status];
  const open = r.status === "review";
  return (
    <article className="card overflow-hidden" aria-labelledby={`b-${r.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 px-5 py-4 sm:px-6">
        <div className="min-w-0">
          <h2 id={`b-${r.id}`} className="font-bold text-ink">
            {r.reference}
          </h2>
          <p className="text-sm text-muted">
            Sold {when(r.soldAt, zone)} by {r.cashierName} on {r.deviceName || "a counter"}, {r.branchName}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-lg font-bold text-ink tabular-nums">{formatPaise(r.totalPaise)}</span>
          <ToneBadge tone={tone}>{label}</ToneBadge>
        </div>
      </div>
      {open && (
        <div className="mx-5 rounded-2xl bg-critical-soft px-4 py-3 text-sm sm:mx-6">
          <p className="font-semibold text-ink">{r.reasons.map(reasonLabel).join(". ")}</p>
          <p className="mt-0.5 text-ink">{r.message}</p>
        </div>
      )}
      {r.saleNumber && (
        <p className="px-5 text-sm text-ink-soft sm:px-6">
          Recorded as{" "}
          <Link href={`/w/${slug}/sales/${r.saleId}`} className="font-semibold text-forest-800 underline underline-offset-2">
            {r.saleNumber}
          </Link>
        </p>
      )}
      {r.status === "closed" && <p className="px-5 text-sm text-ink-soft sm:px-6">{r.message}</p>}
      <div className="overflow-x-auto px-5 py-4 sm:px-6" role="region" aria-label={`Items of ${r.reference}`} tabIndex={0}>
        <table className="w-full min-w-120 text-sm">
          <caption className="sr-only">Items on {r.reference}, as sold and as the shop has them now</caption>
          <thead>
            <tr className="text-left text-muted">
              <th className="pb-2 font-medium">Item</th>
              <th className="pb-2 text-right font-medium">Pairs</th>
              <th className="pb-2 text-right font-medium">Sold at</th>
              {open && <th className="pb-2 text-right font-medium">Price now</th>}
              {open && <th className="pb-2 text-right font-medium">Stock now</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {r.lines.map((l) => (
              <tr key={l.sku}>
                <td className="py-2 pe-3">
                  <span className="font-semibold text-ink">{l.label}</span>
                  <span className="block text-xs text-muted">{l.sku}</span>
                </td>
                <td className="py-2 text-right tabular-nums">{l.quantity}</td>
                <td className="py-2 text-right tabular-nums">{formatPaise(l.soldPaise)}</td>
                {open && <td className={l.nowPaise !== null && l.nowPaise !== l.pricePaise ? "py-2 text-right font-semibold text-critical tabular-nums" : "py-2 text-right tabular-nums"}>{l.nowPaise === null ? "Deleted" : formatPaise(l.nowPaise)}</td>}
                {open && <td className={(l.available ?? 0) < l.quantity ? "py-2 text-right font-semibold text-critical tabular-nums" : "py-2 text-right tabular-nums"}>{l.available ?? 0}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-sm text-ink-soft">Paid: {r.payments.map((p) => `${payLabel(p.method)} ${formatPaise(p.amountPaise)}${p.reference ? ` (${p.reference})` : ""}`).join(", ") || "Nothing due"}</p>
        {r.remarks.map((x) => (
          <p key={x} className="mt-1 text-sm text-muted">
            {x}
          </p>
        ))}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3 border-t border-line bg-mint-50/50 px-5 py-3 sm:px-6">
        <details className="text-sm">
          <summary className="flex min-h-9 cursor-pointer items-center gap-1.5 font-semibold text-forest-800">
            <Clock3 className="size-4" aria-hidden="true" />
            History
          </summary>
          <ul className="mt-1 grid gap-1 pb-1">
            {r.history.map((h, i) => (
              <li key={i} className="text-ink-soft">
                <span className="text-muted">{when(h.at, zone)}</span> {HISTORY[h.what] ?? h.what} by {h.by || "SoleSync"}
                {h.note && `: ${h.note}`}
              </li>
            ))}
          </ul>
        </details>
        {r.mayDecide ? <ReviewActions slug={slug} id={r.id} reference={r.reference} totalPaise={r.totalPaise} mayAccept={r.mayAccept} owner={owner} /> : open && <p className="py-2 text-sm text-muted">The owner decides this one.</p>}
      </div>
    </article>
  );
}
