import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AppHeader } from "@/components/auth/AppHeader";
import { Wizard } from "@/components/onboarding/Wizard";
import { Container } from "@/components/ui/Container";
import { requireUser } from "@/lib/auth/session";
import { loadDraft } from "@/lib/shop/draft";
import { findUserWorkspace } from "@/lib/shop/workspace";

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
  // Members already have a workspace: never register them twice.
  const workspace = await findUserWorkspace(user.id);
  if (workspace) redirect(`/w/${workspace.slug}`);

  const draft = await loadDraft(user.id);
  return <Wizard user={{ name: user.name, email: user.email }} draft={draft} />;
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
      <div className="h-[32rem] animate-pulse rounded-3xl bg-white/70" />
    </div>
  );
}
