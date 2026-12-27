"use client";

import { useState, useTransition, type ReactNode } from "react";
import { logoutAction, logoutEverywhereAction } from "@/app/actions/auth";
import { Dialog } from "@/components/inventory/kit";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";

/**
 * Logs out, then loads the next page fresh (not a client-side navigation), so
 * nothing from the signed-in session stays in memory for Back to restore, in
 * a browser tab or in the installed app. A POST server action (CSRF-safe).
 *
 * On an offline counter the shop's data is removed from the device first. If
 * bills would be left behind, the person is asked.
 */
export function LogoutButton({ everywhere = false, className, formClassName, children }: { everywhere?: boolean; className?: string; formClassName?: string; children: ReactNode }) {
  const [pending, start] = useTransition();
  const [left, setLeft] = useState<{ unsent: number; held: number } | null>(null);
  const leave = (clear: boolean) =>
    start(async () => {
      if (clear) await import("@/lib/offline/client/logout").then((m) => m.clearForLogout()).catch((e) => console.error("[offline] logout", e));
      const next = await (everywhere ? logoutEverywhereAction() : logoutAction());
      window.location.replace(next);
    });
  const ask = () =>
    start(async () => {
      if ((localStorage.getItem("solesync.offline") ?? "{}") === "{}") return leave(false);
      const found = await import("@/lib/offline/client/logout").then((m) => m.beforeLogout()).catch(() => ({ unsent: 0, held: 0 }));
      if (found.unsent || found.held) setLeft(found);
      else leave(true);
    });
  const n = left?.unsent ?? 0;
  return (
    <>
      <form className={formClassName} action={ask}>
        <button type="submit" disabled={pending} aria-busy={pending || undefined} className={className}>
          {children}
        </button>
      </form>
      <Dialog
        open={Boolean(left)}
        onClose={() => setLeft(null)}
        title={n ? "Some bills are only on this device" : "Held bills will be deleted"}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setLeft(null)} className={secondarySmall}>
              Stay logged in
            </button>
            <button type="button" disabled={pending} onClick={() => leave(true)} className={primarySmall}>
              Log out anyway
            </button>
          </>
        }
      >
        <div className="grid gap-2 text-sm text-ink-soft">
          {n > 0 && (
            <p>
              {n} {n === 1 ? "bill has" : "bills have"} not been synchronized. If you log out, {n === 1 ? "it stays" : "they stay"} on this device and {n === 1 ? "is" : "are"} sent when you log in here again. Do not clear the browser&apos;s data.
            </p>
          )}
          {Boolean(left?.held) && (
            <p>
              {left!.held} {left!.held === 1 ? "bill" : "bills"} held on this device will be deleted. No stock or money has moved for {left!.held === 1 ? "it" : "them"}.
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
