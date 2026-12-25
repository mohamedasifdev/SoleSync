import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AppHeader } from "@/components/auth/AppHeader";
import { Wizard } from "@/components/onboarding/Wizard";
import { Container } from "@/components/ui/Container";
import { requireUser } from "@/lib/auth/session";
import { loadDraft } from "@/lib/shop/draft";
import { pendingInvitationsFor } from "@/lib/rbac/team";
import { ROLE_LABELS } from "@/lib/rbac/permissions";
import { findOwnedWorkspace, listUserWorkspaces } from "@/lib/shop/workspace";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

export const metadata: Metadata = { title: "Set up your shop", robots: { index: false } };

export default function OnboardingPage() {
  return (
    <>
      <AppHeader />
      <main id="main">
        <Container className="py-8 sm:py-12">
          <Suspense fallback={<WizardSkeleton />}>
            <OnboardingContent />
          </Suspense>
        </Container>
      </main>
    </>
  );
}

async function OnboardingContent() {
  const user = await requireUser("/onboarding");
  // Owners already have their shop: never register them twice.
  const owned = await findOwnedWorkspace(user.id);
  if (owned) redirect(`/w/${owned.slug}`);

  const [draft, workspaces, invitations] = await Promise.all([loadDraft(user.id), listUserWorkspaces(user.id), pendingInvitationsFor(user.email)]);
  return (
    <>
      {(workspaces.length > 0 || invitations.length > 0) && (
        <div className="mb-8 rounded-2xl bg-white/80 p-4 text-sm ring-1 ring-line sm:p-5">
          {invitations.map((i) => (
            <p key={i.shopName} className="text-ink">
              You have been invited to join <strong>{i.shopName}</strong> as {ROLE_LABELS[i.role]}. Open the link in your invitation email to accept, no shop setup needed.
            </p>
          ))}
          {workspaces.length > 0 && (
            <p className="text-ink-soft">
              Setting up your own shop is optional.{" "}
              <Link href="/workspace" className="font-semibold text-forest-800 underline">
                Back to your workspace
              </Link>
            </p>
          )}
        </div>
      )}
      <Wizard user={{ name: user.name, email: user.email }} draft={draft} />
    </>
  );
}

function WizardSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-12" aria-busy="true" aria-label="Loading shop setup">
      <div className="space-y-3">
        <div className="h-4 w-24 animate-pulse rounded bg-white/70" />
        <div className="h-8 w-48 animate-pulse rounded-lg bg-white/70" />
        <div className="hidden space-y-2 pt-6 lg:block">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-13 animate-pulse rounded-2xl bg-white/50" />
          ))}
        </div>
      </div>
      <LoadingPanel className="h-[32rem]" />
    </div>
  );
}
