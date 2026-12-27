"use client";

import { RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { readHint } from "@/lib/offline/client/hint";

/**
 * App-wide PWA behaviour, mounted once in the root layout:
 * - registers the service worker (production builds only);
 * - offers a new version when one has been deployed, instead of swapping
 *   code under someone mid-task;
 * - shows when the connection drops and comes back, and refreshes the
 *   page's data on reconnect;
 * - ends the launch animation of the installed app.
 */
export function PwaRuntime() {
  return (
    <>
      <LaunchCleanup />
      <ConnectionStatus />
      <UpdatePrompt />
    </>
  );
}

function LaunchCleanup() {
  useEffect(() => {
    const html = document.documentElement;
    if (!html.classList.contains("ss-splash")) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => html.classList.remove("ss-splash"), reduce ? 800 : 1700);
    return () => clearTimeout(t);
  }, []);
  return null;
}

// --- Connectivity ---------------------------------------------------------------------

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

function ConnectionStatus() {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const router = useRouter();
  const wasOffline = useRef(false);
  const [back, setBack] = useState(false);

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      return;
    }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    // Data may have changed while away: reload what's on screen from the server.
    router.refresh();
    const show = setTimeout(() => setBack(true), 0);
    const hide = setTimeout(() => setBack(false), 3000);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [online, router]);

  // An offline counter says so itself, and what still works.
  if ((online && !back) || Object.values(readHint()).some((c) => c.ready)) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex justify-center px-3" role="status" aria-live="polite">
      <p
        className={cn(
          "pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold shadow-lift ring-1",
          online ? "bg-white text-forest-800 ring-line" : "bg-forest-950 text-white ring-forest-900",
        )}
      >
        {online ? <Wifi className="size-4 text-mint-600" aria-hidden="true" /> : <WifiOff className="size-4 text-mint-300" aria-hidden="true" />}
        {online ? "Back online" : "You're offline. Changes can't be saved until you reconnect."}
      </p>
    </div>
  );
}

// --- Service worker and updates ---------------------------------------------------------

/** Code is never swapped while bills exist only on this device. */
const everyFewSeconds = (onChange: () => void) => {
  const timer = setInterval(onChange, 5_000);
  return () => clearInterval(timer);
};

function UpdatePrompt() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [applying, setApplying] = useState(false);
  const unsent = useSyncExternalStore(everyFewSeconds, () => Object.values(readHint()).reduce((n, c) => n + c.pending, 0), () => 0);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let reg: ServiceWorkerRegistration | undefined;
    let reloading = false;
    let controlled = Boolean(navigator.serviceWorker.controller);

    const offer = (worker: ServiceWorker | null) => {
      // Only an update needs asking; the very first install just activates.
      if (worker && navigator.serviceWorker.controller) setWaiting(worker);
    };
    const onControllerChange = () => {
      // On a first visit the new worker takes over a page that already runs the
      // current code. Reloading then would play the page's intro a second time.
      if (!controlled) {
        controlled = true;
        return;
      }
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    const check = () => {
      if (document.visibilityState === "visible") reg?.update().catch(() => undefined);
    };

    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((r) => {
        reg = r;
        offer(r.waiting);
        r.addEventListener("updatefound", () => {
          const worker = r.installing;
          worker?.addEventListener("statechange", () => {
            if (worker.state === "installed") offer(worker);
          });
        });
      })
      .catch((error) => console.warn("[pwa] service worker registration failed", error));

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", check);
    const hourly = setInterval(check, 60 * 60_000);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", check);
      clearInterval(hourly);
    };
  }, []);

  if (!waiting) return null;
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-3 bottom-3 z-[60] flex justify-center sm:inset-x-auto sm:start-1/2 sm:-translate-x-1/2">
      <div className="flex items-center gap-3 rounded-full bg-forest-950 py-2 ps-4 pe-2 text-sm text-white shadow-lift">
        <span>{unsent ? `A new version is ready. Update after your ${unsent === 1 ? "bill is" : `${unsent} bills are`} synchronized.` : "A new version of SoleSync is ready."}</span>
        <button
          type="button"
          disabled={applying || unsent > 0}
          onClick={() => {
            setApplying(true);
            waiting.postMessage("SKIP_WAITING");
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 font-semibold text-forest-900 transition-colors hover:bg-mint-100 disabled:opacity-60"
        >
          <RefreshCw className={cn("size-3.5", applying && "animate-spin")} aria-hidden="true" />
          Update
        </button>
      </div>
    </div>
  );
}
