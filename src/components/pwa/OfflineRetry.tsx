"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

/** Retries the page the person was opening; reloads by itself when the connection returns. */
export function OfflineRetry() {
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const back = () => window.location.reload();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, []);

  return (
    <div className="mt-8 flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={() => {
          setChecking(true);
          window.location.reload();
        }}
        className="inline-flex h-11 items-center gap-2 rounded-full bg-forest-900 px-6 text-sm font-semibold text-white transition-colors hover:bg-forest-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-500"
      >
        {checking ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="size-4" aria-hidden="true" />}
        Try again
      </button>
      <p className="text-sm text-muted">This page reloads on its own as soon as you&apos;re back online.</p>
    </div>
  );
}
