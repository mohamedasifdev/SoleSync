"use client";

import { Download, Share, SquarePlus, X } from "lucide-react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { Dialog } from "@/components/inventory/kit";
import { primarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { dismissInstall, installDismissed, promptInstall, useInstallState } from "@/lib/pwa/install";

/** Steps for Safari on iPhone and iPad, which installs from the Share sheet. */
function IosSteps({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title="Add SoleSync to your Home Screen"
      description="It opens full screen, like any other app on your phone."
      footer={
        <button type="button" className={primarySmall} onClick={onClose}>
          Done
        </button>
      }
    >
      <ol className="space-y-3 text-sm text-ink-soft">
        <li className="flex items-start gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-mint-50 text-forest-800 ring-1 ring-line">
            <Share className="size-4" aria-hidden="true" />
          </span>
          <span className="pt-1.5">
            Tap <span className="font-semibold text-ink">Share</span> in Safari&apos;s toolbar.
          </span>
        </li>
        <li className="flex items-start gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-mint-50 text-forest-800 ring-1 ring-line">
            <SquarePlus className="size-4" aria-hidden="true" />
          </span>
          <span className="pt-1.5">
            Choose <span className="font-semibold text-ink">Add to Home Screen</span>, then <span className="font-semibold text-ink">Add</span>.
          </span>
        </li>
      </ol>
    </Dialog>
  );
}

function useInstall() {
  const state = useInstallState();
  const [ios, setIos] = useState(false);
  const available = !state.standalone && (state.canPrompt || state.ios);
  const install = async () => {
    if (state.canPrompt) await promptInstall();
    else if (state.ios) setIos(true);
  };
  return { available, install, steps: <IosSteps open={ios} onClose={() => setIos(false)} /> };
}

/** "Install app" entry for the account menu; renders nothing when installing isn't possible. */
export function InstallMenuItem({ className, onDone }: { className: string; onDone?: () => void }) {
  const { available, install, steps } = useInstall();
  return (
    <>
      {available && (
        <button
          type="button"
          className={className}
          onClick={async () => {
            await install();
            onDone?.();
          }}
        >
          <Download className="size-4 text-forest-800" aria-hidden="true" />
          Install SoleSync app
        </button>
      )}
      {steps}
    </>
  );
}

const subscribeNoop = () => () => {};

/**
 * A quiet offer to install, shown inside the workspace once the browser says
 * the app can be installed. Hidden in the installed app, after installing, and
 * for 30 days after "Not now".
 */
export function InstallBanner() {
  const { available, install, steps } = useInstall();
  const dismissedAtLoad = useSyncExternalStore(subscribeNoop, installDismissed, () => true);
  const [hidden, setHidden] = useState(false);
  // Never over the counter or the assistant: the card would lie on top of "Take payment" or "Ask".
  const covers = /\/(billing|assistant)$/.test(usePathname());
  if (!available || dismissedAtLoad || hidden || covers) return steps;
  return (
    <>
      {/* Keeps the end of the page scrollable clear of the floating card on phones. */}
      <div aria-hidden="true" className="h-24 shrink-0 sm:hidden" />
      <div
        role="region"
        aria-label="Install SoleSync"
        className={cn(
          "glass fixed inset-x-3 bottom-3 z-50 flex items-center gap-3 p-3 pe-2 sm:inset-x-auto sm:end-5 sm:bottom-5 sm:w-96",
          "pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3",
        )}
      >
        <Image src="/icons/icon-192.png" alt="" width={44} height={44} className="size-11 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Install SoleSync</p>
          <p className="text-xs text-ink-soft">Open your shop from the home screen, full screen.</p>
        </div>
        <button
          type="button"
          className={cn(primarySmall, "shrink-0")}
          onClick={async () => {
            await install();
          }}
        >
          Install
        </button>
        <button
          type="button"
          aria-label="Not now"
          title="Not now"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-soft transition-colors hover:bg-white/70 focus-visible:outline-2 focus-visible:outline-mint-500"
          onClick={() => {
            dismissInstall();
            setHidden(true);
          }}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      {steps}
    </>
  );
}
