import type { Metadata } from "next";
import { ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AppHeader } from "@/components/auth/AppHeader";
import { ShopLogo } from "@/components/onboarding/ShopLogo";
import { Container } from "@/components/ui/Container";
import { requireUser } from "@/lib/auth/session";
import { ROLE_LABELS } from "@/lib/rbac/permissions";
import { findOwnedWorkspace, listUserWorkspaces } from "@/lib/shop/workspace";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

export const metadata: Metadata = { title: "Choose a workspace", robots: { index: false } };

/** One workspace: open it. Several: choose. None: set up a shop. */
export default function WorkspaceIndexPage() {
  return (
    <Suspense fallback={<LoadingPanel label="Opening your workspace" className="min-h-dvh rounded-none bg-transparent" />}>
      <OpenWorkspace />
    </Suspense>
  );
}

async function OpenWorkspace() {
  const user = await requireUser("/workspace");
  const [workspaces, owned] = await Promise.all([listUserWorkspaces(user.id), findOwnedWorkspace(user.id)]);
  if (workspaces.length === 0) redirect("/onboarding");
  if (workspaces.length === 1) redirect(`/w/${workspaces[0].slug}`);

  return (
    <>
      <AppHeader />
      <main id="main">
        <Container className="max-w-xl py-12 sm:py-16">
          <h1 className="text-3xl font-bold tracking-tight text-ink">Choose a workspace</h1>
          <p className="mt-2 text-muted">You belong to {workspaces.length} shops. You can switch at any time from the shop name at the top left.</p>
          <ul className="mt-8 space-y-3">
            {workspaces.map((w) => (
              <li key={w.slug}>
                <Link href={`/w/${w.slug}`} className="card card-hover flex items-center gap-4 p-4">
                  <ShopLogo name={w.displayName} logoUrl={w.logoUrl} accent={w.accentColor} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-ink">{w.displayName}</span>
                    <span className="block text-sm text-muted">{ROLE_LABELS[w.role]}</span>
                  </span>
                  <ChevronRight className="size-5 text-muted" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
          {!owned && (
            <Link href="/onboarding" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-forest-800 hover:underline">
              <Plus className="size-4" aria-hidden="true" />
              Create your own shop
            </Link>
          )}
        </Container>
      </main>
    </>
  );
}
