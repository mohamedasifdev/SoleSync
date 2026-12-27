import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { Empty, PageHeader, SubNav } from "@/components/inventory/layout";
import { SyncCenter } from "@/components/offline/SyncCenter";
import { offlineTabs } from "@/components/offline/tabs";
import { Shell } from "@/components/purchases/Shell";
import { waitingReviews } from "@/lib/offline/review";
import { offlineSettings } from "@/lib/offline/settings";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Offline billing", robots: { index: false } };

export default function OfflineBillingPage(props: PageProps<"/w/[slug]/offline">) {
  return (
    <Shell>
      <Center {...props} />
    </Shell>
  );
}

async function Center({ params }: PageProps<"/w/[slug]/offline">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "billing.operate");
  const [settings, review] = await Promise.all([offlineSettings(ctx.shop.id), waitingReviews(ctx)]);
  const branch = ctx.currentBranch;
  return (
    <>
      <PageHeader title="Offline billing" description="Keep billing when the internet drops. Bills are sent when it returns." />
      <SubNav label="Offline billing sections" current="center" items={offlineTabs(ctx.shop.slug, { review, canReview: can(ctx, "offline.review"), owner: can(ctx, "offline.manage") })} />
      {branch ? (
        <SyncCenter key={branch.id} slug={ctx.shop.slug} shopId={String(ctx.shop.id)} userId={ctx.userId} branch={{ id: branch.id, name: branch.name }} enabled={settings.enabled} allowed={can(ctx, "offline.use")} owner={ctx.role === "owner"} />
      ) : (
        <div className="card mt-5">
          <Empty icon={<Building2 className="size-5" aria-hidden="true" />} title="You are not assigned to a branch">
            A counter belongs to a branch. Ask the shop owner to assign you to one.
          </Empty>
        </div>
      )}
    </>
  );
}
