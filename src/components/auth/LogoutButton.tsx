"use client";

import { useTransition, type ReactNode } from "react";
import { logoutAction, logoutEverywhereAction } from "@/app/actions/auth";

/**
 * Logs out, then loads the next page fresh (not a client-side navigation), so
 * nothing from the signed-in session stays in memory for Back to restore, in
 * a browser tab or in the installed app. A POST server action (CSRF-safe).
 */
export function LogoutButton({ everywhere = false, className, formClassName, children }: { everywhere?: boolean; className?: string; formClassName?: string; children: ReactNode }) {
  const [pending, start] = useTransition();
  return (
    <form
      className={formClassName}
      action={() =>
        start(async () => {
          const next = await (everywhere ? logoutEverywhereAction() : logoutAction());
          window.location.replace(next);
        })
      }
    >
      <button type="submit" disabled={pending} aria-busy={pending || undefined} className={className}>
        {children}
      </button>
    </form>
  );
}
