import type { Metadata } from "next";
import { PageHeader, SubNav } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { SettingsForm } from "@/components/sales/SettingsForm";
import { billingTabs } from "@/components/sales/shared";
import { requireWorkspace } from "@/lib/rbac/context";
import { billingSetup } from "@/lib/sales/common";
import { listHeld } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Billing settings", robots: { index: false } };

export default function BillingSettingsPage(props: PageProps<"/w/[slug]/billing/settings">) {
  return (
    <Shell>
      <Settings {...props} />
    </Shell>
  );
}

async function Settings({ params }: PageProps<"/w/[slug]/billing/settings">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "settings.manage");
  const [setup, held] = await Promise.all([billingSetup(ctx), listHeld(ctx, ctx.currentBranch?.id)]);
  return (
    <>
      <PageHeader title="Billing settings" description="Rules for every branch. They apply from the next bill; past bills do not change." />
      <SubNav label="Billing sections" current="settings" items={billingTabs(ctx.shop.slug, held.length, true)} />
      <SettingsForm slug={ctx.shop.slug} initial={setup.settings} chargesGst={setup.chargesGst} />
    </>
  );
}
