import type { Metadata } from "next";
import { Suspense } from "react";
import { ActivityList } from "@/components/workspace/dashboard/parts";
import { Container } from "@/components/ui/Container";
import { shopTimeZone } from "@/lib/dashboard/data";
import { listAudit } from "@/lib/rbac/branches";
import { requireWorkspace } from "@/lib/rbac/context";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

export const metadata: Metadata = { title: "Activity log", robots: { index: false } };

const LIMIT = 100;

export default function ActivityPage({ params }: PageProps<"/w/[slug]/activity">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<LoadingPanel label="Loading activity" className="h-64" />}>
          <Activity params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Activity({ params }: Pick<PageProps<"/w/[slug]/activity">, "params">) {
  const { slug } = await params;
  // Owners only: managers and staff get the access-denied page.
  const { ctx } = await requireWorkspace(slug, "audit.view");
  const [rows, timeZone] = await Promise.all([listAudit(ctx, LIMIT), shopTimeZone(ctx)]);

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">Activity log</h1>
        <p className="mt-2 max-w-2xl text-muted">Changes to your team, invitations and branches, newest first. Each entry records who made the change.</p>
      </div>
      <section aria-label="Activity" className="card max-w-3xl p-5 sm:p-6">
        <ActivityList rows={rows} timeZone={timeZone} empty="Nothing has been recorded yet. Inviting someone or adding a branch will appear here." />
        {rows.length === LIMIT && <p className="mt-5 border-t border-line pt-4 text-xs text-muted">Showing the latest {LIMIT} changes.</p>}
      </section>
    </>
  );
}
