import type { Metadata } from "next";
import { PageHeader } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { StockRules } from "@/components/reports/actions";
import { requireWorkspace } from "@/lib/rbac/context";
import { analyticsOf } from "@/lib/reports/settings";
import { Shop } from "@/models/Shop";

export const metadata: Metadata = { title: "Stock rules", robots: { index: false } };

export default function SettingsPage(props: PageProps<"/w/[slug]/reports/settings">) {
  return (
    <Shell>
      <Rules {...props} />
    </Shell>
  );
}

async function Rules({ params }: PageProps<"/w/[slug]/reports/settings">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "reports.all");
  const shop = await Shop.findById(ctx.shop.id).select("analytics").lean();
  return (
    <>
      <PageHeader title="Stock rules" description="When stock counts as fast, slow or dead. Reports for every branch use the same rules." back={{ href: `/w/${ctx.shop.slug}/reports`, label: "Reports" }} />
      <StockRules slug={ctx.shop.slug} settings={analyticsOf(shop?.analytics)} />
    </>
  );
}
