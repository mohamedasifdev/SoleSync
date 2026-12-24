"use client";

import { AlertCircle, RotateCw } from "lucide-react";
import { catchError, type ErrorInfo } from "next/error";
import { useTransition } from "react";

/**
 * Keeps one failing dashboard panel from taking down the page: the panel
 * shows what failed and a retry, the rest of the dashboard stays usable.
 */
function PanelError({ title }: { title: string }, { retry }: ErrorInfo) {
  return <PanelErrorView title={title} retry={retry} />;
}

function PanelErrorView({ title, retry }: { title: string; retry: () => void }) {
  const [pending, start] = useTransition();
  return (
    <section className="card p-5 sm:p-6" aria-label={title}>
      <h2 className="text-base font-bold text-ink">{title}</h2>
      <div role="alert" className="mt-4 flex items-start gap-3 rounded-2xl bg-critical-soft p-4 text-sm text-critical">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">This panel could not be loaded.</p>
          <p className="mt-0.5 text-critical/90">The rest of the dashboard is unaffected. Try again, or reload the page.</p>
          <button
            type="button"
            onClick={() => start(() => retry())}
            disabled={pending}
            className="mt-3 inline-flex h-9 items-center gap-2 rounded-full bg-white px-3.5 text-sm font-semibold text-ink ring-1 ring-critical/30 hover:bg-critical-soft/60 disabled:opacity-60"
          >
            <RotateCw className={pending ? "size-4 animate-spin" : "size-4"} aria-hidden="true" />
            Try again
          </button>
        </div>
      </div>
    </section>
  );
}

export const PanelBoundary = catchError(PanelError);
