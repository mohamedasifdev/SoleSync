import type { Metadata } from "next";
import { Suspense } from "react";
import { BranchManager } from "@/components/workspace/BranchManager";
import { Container } from "@/components/ui/Container";
import { listBranches } from "@/lib/rbac/branches";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { Shop } from "@/models/Shop";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

export const metadata: Metadata = { title: "Branches", robots: { index: false } };

export default function BranchesPage({ params }: PageProps<"/w/[slug]/branches">) {
  return (
    <main id="main">
      <Container className="py-8 sm:py-10">
        <Suspense fallback={<LoadingPanel className="h-64" />}>
          <Branches params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Branches({ params }: Pick<PageProps<"/w/[slug]/branches">, "params">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "branches.view");
  const canManage = can(ctx, "branches.manage");
  const [branches, shop] = await Promise.all([listBranches(ctx), canManage ? Shop.findById(ctx.shop.id).select("address").lean() : null]);

  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Branches</h1>
        <p className="mt-2 max-w-2xl text-muted">
          {canManage
            ? "Every outlet of your shop. Assign employees to branches from the Team page; they only see the branches they are assigned to."
            : "The branches you are assigned to."}
        </p>
      </div>
      <BranchManager
        slug={ctx.shop.slug}
        branches={branches}
        canManage={canManage}
        defaults={{ state: shop?.address?.state ?? "", district: shop?.address?.district ?? "", city: shop?.address?.city ?? "" }}
      />
    </>
  );
}
