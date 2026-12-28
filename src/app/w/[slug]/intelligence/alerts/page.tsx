import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { Pagination } from "@/components/inventory/layout";
import { AlertItem } from "@/components/intelligence/parts";
import { pageHref } from "@/components/purchases/Shell";
import { cn } from "@/lib/cn";
import { ALERT_LABELS, BASIS_LABELS, listAlerts } from "@/lib/intelligence/alerts";
import type { AlertType } from "@/models/Intelligence";
import Link from "next/link";

export const metadata: Metadata = { title: "Alerts", robots: { index: false } };

export default function AlertsPage(props: PageProps<"/w/[slug]/intelligence/alerts">) {
  return (
    <Shell>
      <Alerts {...props} />
    </Shell>
  );
}

const STATUS = { open: "New", acknowledged: "Seen", resolved: "Done", dismissed: "Dismissed" } as const;

async function Alerts(props: PageProps<"/w/[slug]/intelligence/alerts">) {
  const page = await loadIntelPage(props);
  const { ctx, slug, plan, sp } = page;
  const list = await listAlerts(ctx, { type: sp.type, status: sp.status, branch: sp.branch, page: Math.max(1, Math.floor(Number(sp.page) || 1)) });
  const base = `/w/${slug}/intelligence/alerts`;
  const query = { type: sp.type, status: list.status === "open" ? undefined : list.status, branch: sp.branch };
  const chip = (on: boolean) => cn("inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mint-500", on ? "bg-forest-900 text-white" : "bg-white text-ink-soft ring-1 ring-line hover:bg-mint-50");
  const kinds = (Object.keys(ALERT_LABELS) as AlertType[]).filter((k) => list.counts[k] || k === sp.type);
  return (
    <IntelFrame page={page} tab="alerts" title="Alerts" description="Points worth a look, raised after each calculation. They stay in SoleSync: no message is sent to anyone." filters={false}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="State of the alerts" className="flex flex-wrap gap-2">
          {Object.entries(STATUS).map(([k, label]) => (
            <Link key={k} href={pageHref(base, { ...query, status: k === "open" ? undefined : k })(1)} aria-current={k === list.status ? "true" : undefined} className={chip(k === list.status)}>
              {label}
              {k === "open" && list.open > 0 && <span className="tabular-nums opacity-75">{list.open}</span>}
            </Link>
          ))}
        </nav>
        {plan.branches.length > 1 && (
          <nav aria-label="Branch" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {[{ id: "", name: "Everything" }, ...plan.branches].map((b) => (
              <Link key={b.id} href={pageHref(base, { ...query, branch: b.id || undefined })(1)} aria-current={(sp.branch ?? "") === b.id ? "true" : undefined} className="font-semibold text-forest-800 underline-offset-4 hover:underline aria-[current]:text-ink aria-[current]:underline">
                {b.name}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {list.status === "open" && kinds.length > 1 && (
        <nav aria-label="Kind of alert" className="flex flex-wrap gap-2">
          {[["", "All kinds"] as const, ...kinds.map((k) => [k, ALERT_LABELS[k]] as const)].map(([k, label]) => (
            <Link key={k} href={pageHref(base, { ...query, type: k || undefined })(1)} aria-current={(sp.type ?? "") === k ? "true" : undefined} className={chip((sp.type ?? "") === k)}>
              {label}
              {k && <span className="tabular-nums opacity-75">{list.counts[k]}</span>}
            </Link>
          ))}
        </nav>
      )}
      <section aria-label="Alerts" className="card min-w-0 overflow-hidden">
        {list.items.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-muted">{list.status === "open" ? "Nothing new. Alerts appear after a calculation finds something." : `No alert is marked as ${STATUS[list.status as keyof typeof STATUS].toLowerCase()}.`}</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.items.map((a) => (
              <AlertItem key={a.id} slug={slug} a={a} kind={ALERT_LABELS[a.type]} basis={BASIS_LABELS[a.basis]} />
            ))}
          </ul>
        )}
      </section>
      <Pagination page={Math.max(1, Math.floor(Number(sp.page) || 1))} pages={list.pages} total={list.total} noun={["alert", "alerts"]} hrefFor={pageHref(base, query)} />
    </IntelFrame>
  );
}
