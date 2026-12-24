"use client";

import { AlertCircle, RotateCw } from "lucide-react";
import { useEffect, useTransition } from "react";
import { Container } from "@/components/ui/Container";

/** Unexpected errors inside a workspace page. The shell (sidebar, top bar) stays in place. */
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  const [pending, start] = useTransition();
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";

  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <section role="alert" className="card max-w-2xl p-6 sm:p-8">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-critical-soft text-critical">
            <AlertCircle className="size-5" aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink">This page could not be loaded</h1>
          <p className="mt-2 text-ink-soft">Something went wrong on our side. Try again, and if it keeps happening, reload the page.</p>
          {digest && <p className="mt-2 text-xs text-muted">Reference: {digest}</p>}
          <button
            type="button"
            onClick={() => start(() => retry())}
            disabled={pending}
            className="mt-6 inline-flex h-11 items-center gap-2 rounded-full bg-forest-900 px-5 text-sm font-semibold text-white transition-colors hover:bg-forest-800 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-500"
          >
            <RotateCw className={pending ? "size-4 animate-spin" : "size-4"} aria-hidden="true" />
            Try again
          </button>
        </section>
      </Container>
    </main>
  );
}
