import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { Empty, PageHeader, SubNav } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { Counter } from "@/components/sales/Counter";
import { signature, type CounterCart } from "@/components/sales/cart";
import { billingTabs } from "@/components/sales/shared";
import { catalogOptions } from "@/lib/inventory/catalog";
import { can, requireWorkspace, type WorkspaceContext } from "@/lib/rbac/context";
import { receiptDefaults } from "@/lib/receipts/documents";
import { findHeld } from "@/lib/sales/billing";
import { customerSnapshot } from "@/lib/sales/common";
import { counterCatalogue, counterSetup, listHeld } from "@/lib/sales/queries";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "New bill", robots: { index: false } };

export default function BillingPage(props: PageProps<"/w/[slug]/billing">) {
  return (
    <Shell>
      <Billing {...props} />
    </Shell>
  );
}

async function Billing({ params, searchParams }: PageProps<"/w/[slug]/billing">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "billing.operate");
  const branch = ctx.currentBranch;
  if (!branch) {
    return (
      <div className="card">
        <Empty icon={<Building2 className="size-5" aria-hidden="true" />} title="You are not assigned to a branch">
          Bills are made at a branch. Ask the shop owner to assign you to one.
        </Empty>
      </div>
    );
  }
  const sp = await searchParams;
  const heldId = first(sp.held);
  // From picture search or another page: a product to begin with. Its size is still chosen here.
  const find = first(sp.q)?.trim().slice(0, 80);
  const [receipt, setup, options, initial, waiting, held] = await Promise.all([receiptDefaults(ctx), counterSetup(ctx), catalogOptions(ctx), counterCatalogue(ctx, { branchId: branch.id, q: find }), listHeld(ctx, branch.id), heldId ? loadHeld(ctx, heldId, branch.id) : null]);
  return (
    <>
      <div className="lg:flex lg:items-end lg:justify-between lg:gap-6">
        <PageHeader title="New bill" description={`Billing at ${branch.name}`} />
        <SubNav label="Billing sections" current="counter" items={billingTabs(ctx.shop.slug, waiting.length, can(ctx, "settings.manage"))} />
      </div>
      <Counter
        key={`${branch.id}:${heldId ?? ""}:${find ?? ""}`}
        slug={ctx.shop.slug}
        branch={{ id: branch.id, name: branch.name }}
        // One unfinished bill per person and branch, so a shared computer never shows someone else's.
        storageKey={`solesync.bill.${ctx.shop.id}.${ctx.userId}.${branch.id}`}
        setup={setup}
        filters={{ brands: options.brands.filter((b) => !b.archived), categories: options.categories.filter((c) => !c.archived) }}
        initial={initial}
        held={held}
        heldCount={waiting.length}
        receipt={receipt}
        find={find}
        scope={offlineScope(ctx, branch.id)}
      />
    </>
  );
}

/** Bills already on the device are sent by the status in the top bar, whatever the permission is now. */
const offlineScope = (ctx: WorkspaceContext, branchId: string) => (can(ctx, "offline.use") ? { slug: ctx.shop.slug, shopId: String(ctx.shop.id), userId: ctx.userId, branchId } : null);

async function loadHeld(ctx: WorkspaceContext, id: string, branchId: string): Promise<{ cart: CounterCart; label: string; version: string } | null> {
  const doc = await findHeld(ctx, id);
  if (!doc || doc.status !== "held" || String(doc.branchId) !== branchId) return null;
  const { customerId, ...cart } = JSON.parse(JSON.stringify(doc.cart)) as typeof doc.cart;
  const customer = customerId ? await customerSnapshot(ctx, customerId) : null;
  return {
    label: doc.label,
    version: `${doc._id}:${doc.updatedAt.getTime()}`,
    cart: {
      ...cart,
      heldId: String(doc._id),
      approved: doc.approval.status === "approved" ? signature(cart) : "",
      customer: customer && { id: customerId, name: customer.snapshot.name, mobile: customer.snapshot.mobile, gstin: customer.snapshot.gstin },
    },
  };
}
