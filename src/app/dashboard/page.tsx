import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AccountCard } from "@/components/auth/AccountCard";
import { AppHeader } from "@/components/auth/AppHeader";
import { Container } from "@/components/ui/Container";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Dashboard", robots: { index: false } };

export default function DashboardPage() {
  return (
    <>
      <AppHeader />
      <main id="main">
        <Container className="py-12 sm:py-16">
          <Suspense fallback={<div className="h-64 animate-pulse rounded-3xl bg-white/70" />}>
            <DashboardContent />
          </Suspense>
        </Container>
      </main>
    </>
  );
}

async function DashboardContent() {
  const user = await requireUser("/dashboard");
  if (!user.onboardingCompleted) redirect("/onboarding");

  return (
    <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
      <section>
        <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">Dashboard</h1>
        <p className="mt-4 text-lg text-muted">Your store dashboard arrives in a later phase of the beta.</p>
      </section>
      <AccountCard user={user} />
    </div>
  );
}
