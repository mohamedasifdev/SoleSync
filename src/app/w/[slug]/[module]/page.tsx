import type { Metadata } from "next";
import { ArrowLeft, Clock3 } from "lucide-react";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Suspense } from "react";
import { Container } from "@/components/ui/Container";
import { plannedModule } from "@/lib/dashboard/modules";
import { requireWorkspace } from "@/lib/rbac/context";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

/**
 * Planned modules (Reports, AI insights, ...). The sidebar links here so a
 * module that is not built yet explains itself instead of a broken link.
 * Unknown names are 404; modules outside the member's role are 403, the
 * same as the real module will be.
 */
export async function generateMetadata({ params }: PageProps<"/w/[slug]/[module]">): Promise<Metadata> {
  const { module } = await params;
  return { title: plannedModule(module)?.label ?? "Not found", robots: { index: false } };
}

export default function PlannedModulePage({ params }: PageProps<"/w/[slug]/[module]">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<LoadingPanel className="h-64 max-w-2xl" />}>
          <Planned params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Planned({ params }: Pick<PageProps<"/w/[slug]/[module]">, "params">) {
  const { slug, module } = await params;
  const def = plannedModule(module);
  if (!def) notFound();
  const { ctx } = await requireWorkspace(slug);
  if (!def.allowed((p) => ctx.permissions.has(p))) forbidden();

  return (
    <section aria-labelledby="planned-title" className="card max-w-2xl p-6 sm:p-8">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-mint-50 px-2.5 py-1 text-xs font-medium text-ink-soft ring-1 ring-line">
        <Clock3 className="size-3.5 text-muted" aria-hidden="true" />
        Not available yet
      </span>
      <h1 id="planned-title" className="mt-4 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
        {def.label}
      </h1>
      <p className="mt-3 text-ink-soft">{def.planned}</p>
      <p className="mt-3 text-sm text-muted">
        This module is planned for a later update of SoleSync. Nothing in it can be used yet, and no data is shown in its place.
      </p>
      <Link
        href={`/w/${ctx.shop.slug}`}
        className="mt-6 inline-flex h-11 items-center gap-2 rounded-full bg-forest-900 px-5 text-sm font-semibold text-white transition-colors hover:bg-forest-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-500"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to dashboard
      </Link>
    </section>
  );
}
