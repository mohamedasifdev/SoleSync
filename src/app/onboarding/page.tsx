import type { Metadata } from "next";
import { Building2, Store, Users, type LucideIcon } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AccountCard } from "@/components/auth/AccountCard";
import { AppHeader } from "@/components/auth/AppHeader";
import { Container } from "@/components/ui/Container";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Set up your shop", robots: { index: false } };

export default function OnboardingPage() {
  return (
    <>
      <AppHeader />
      <main id="main">
        <Container className="py-12 sm:py-16">
          <Suspense fallback={<div className="h-64 animate-pulse rounded-3xl bg-white/70" />}>
            <OnboardingContent />
          </Suspense>
        </Container>
      </main>
    </>
  );
}

const steps: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: Store, title: "Shop details", body: "Shop name, GST number and billing preferences." },
  { icon: Building2, title: "Branches", body: "Add each outlet and its address." },
  { icon: Users, title: "Team", body: "Invite staff and set what each person can do." },
];

async function OnboardingContent() {
  const user = await requireUser("/onboarding");
  if (user.onboardingCompleted) redirect("/dashboard");
  const firstName = user.name.split(" ")[0];

  return (
    <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
      <section aria-labelledby="onboarding-title">
        <p className="text-sm font-semibold text-mint-600">Shop setup</p>
        <h1 id="onboarding-title" className="mt-2 text-3xl font-bold tracking-tight text-ink sm:text-4xl">
          Welcome to SoleSync, {firstName}
        </h1>
        <p className="mt-4 max-w-xl text-lg text-muted">
          Your account is ready. Shop setup opens in the next release of the beta; these are the steps it will walk you
          through.
        </p>
        <ol className="mt-8 space-y-4">
          {steps.map((step, i) => {
            const Icon = step.icon;
            return (
              <li key={step.title} className="card flex items-center gap-4 p-4">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-forest-900 text-mint-400">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-bold text-ink">
                    {i + 1}. {step.title}
                  </h2>
                  <p className="text-sm text-muted">{step.body}</p>
                </div>
                <span className="rounded-full bg-mint-50 px-3 py-1 text-xs font-medium text-forest-800 ring-1 ring-mint-200">
                  Coming soon
                </span>
              </li>
            );
          })}
        </ol>
      </section>
      <AccountCard user={user} />
    </div>
  );
}
