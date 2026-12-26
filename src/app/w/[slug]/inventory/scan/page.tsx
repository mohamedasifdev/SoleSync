import type { Metadata } from "next";
import { ScanDesk } from "@/components/inventory/ScanDesk";
import { PageHeader, SubNav, inventoryTabs } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { inventoryAccess } from "@/lib/inventory/access";
import { can, requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Scan", robots: { index: false } };

export default function ScanPage(props: PageProps<"/w/[slug]/inventory/scan">) {
  return (
    <Shell>
      <Scan {...props} />
    </Shell>
  );
}

async function Scan({ params }: PageProps<"/w/[slug]/inventory/scan">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const adjust = can(ctx, "inventory.manage");
  const branch = ctx.currentBranch;
  return (
    <>
      <PageHeader title="Scan" description={branch ? `At ${branch.name}. ${adjust ? "Look an item up, or scan goods in or out of stock." : "Look an item up to see its price and stock."}` : undefined} />
      <SubNav label="Inventory sections" current="scan" items={inventoryTabs(ctx.shop.slug, inventoryAccess(ctx))} />
      {branch ? <ScanDesk key={branch.id} slug={ctx.shop.slug} branch={{ id: branch.id, name: branch.name }} can={{ adjust, manage: can(ctx, "barcodes.manage"), print: can(ctx, "labels.print") }} /> : <p className="card mt-6 p-6 text-sm text-muted">You are not assigned to an active branch yet.</p>}
    </>
  );
}
