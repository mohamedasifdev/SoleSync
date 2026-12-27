import type { Metadata } from "next";
import { MonitorSmartphone } from "lucide-react";
import { Empty, PageHeader, SubNav } from "@/components/inventory/layout";
import { DeviceActions } from "@/components/offline/DeviceActions";
import { ToneBadge } from "@/components/offline/parts";
import { OfflineSettingsForm } from "@/components/offline/SettingsForm";
import { offlineTabs } from "@/components/offline/tabs";
import { Shell } from "@/components/purchases/Shell";
import { when } from "@/components/sales/shared";
import { shopTimeZone } from "@/lib/dashboard/data";
import { listDevices } from "@/lib/offline/devices";
import { waitingReviews } from "@/lib/offline/review";
import { offlineSettings } from "@/lib/offline/settings";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Offline counters", robots: { index: false } };

export default function CountersPage(props: PageProps<"/w/[slug]/offline/counters">) {
  return (
    <Shell>
      <Counters {...props} />
    </Shell>
  );
}

const STATUS = { active: ["good", "Allowed"], pending: ["wait", "Waiting for approval"], revoked: ["bad", "Revoked"], closed: ["wait", "Removed"] } as const;

async function Counters({ params }: PageProps<"/w/[slug]/offline/counters">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "offline.manage");
  const [stored, devices, review] = await Promise.all([offlineSettings(ctx.shop.id), listDevices(ctx), waitingReviews(ctx)]);
  const { changedAt: _changedAt, ...settings } = stored;
  void _changedAt;
  const zone = await shopTimeZone(ctx);
  const shown = devices.filter((d) => d.status !== "closed" || d.heldPairs > 0 || d.review > 0).sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"));
  return (
    <>
      <PageHeader title="Offline billing" description="Which devices may bill without internet, and under what rules." />
      <SubNav label="Offline billing sections" current="counters" items={offlineTabs(ctx.shop.slug, { review, canReview: true, owner: true })} />
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <OfflineSettingsForm key={JSON.stringify(settings)} slug={ctx.shop.slug} initial={settings} />
        <section aria-labelledby="counters-title" className="card overflow-hidden">
          <h2 id="counters-title" className="border-b border-line px-5 py-4 font-bold text-ink sm:px-6">
            Counters
          </h2>
          {shown.length === 0 ? (
            <Empty icon={<MonitorSmartphone className="size-5" aria-hidden="true" />} title="No counter yet">
              Open this page&apos;s first tab on the billing computer and choose Prepare this device.
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {shown.map((d) => (
                <li key={d.id} className="grid gap-3 px-5 py-4 sm:px-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">
                        {d.name} <span className="font-normal text-muted">No. {d.number}</span>
                      </p>
                      <p className="text-sm text-muted">
                        {d.userName}, {d.branchName}
                      </p>
                    </div>
                    <ToneBadge tone={STATUS[d.status][0]}>{STATUS[d.status][1]}</ToneBadge>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    {(
                      [
                        ["Last online", d.lastSeenAt && when(d.lastSeenAt, zone)],
                        ["Last bill received", d.lastSyncAt && when(d.lastSyncAt, zone)],
                        ["May bill offline until", d.status === "active" && d.grantExpiresAt && when(d.grantExpiresAt, zone)],
                        ["Pairs set aside", d.heldPairs.toLocaleString("en-IN")],
                        ...(d.review ? [["Bills to review", String(d.review)] as const] : []),
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k}>
                        <dt className="text-muted">{k}</dt>
                        <dd className="font-medium text-ink">{v || "Not yet"}</dd>
                      </div>
                    ))}
                  </dl>
                  <DeviceActions slug={ctx.shop.slug} id={d.id} name={d.name} status={d.status} heldPairs={d.heldPairs} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
