"use client";

import { Check, Download, Share2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

const none = () => () => undefined;

/** The customer's two buttons. The address is read from the page itself, so it is never written into it. */
export function PublicActions({ path, title, share, copied: copiedLabel, download }: { path: string; title: string; share: string; copied: string; download: string }) {
  const [copied, setCopied] = useState(false);
  const canShare = useSyncExternalStore(none, () => typeof navigator.share === "function" || Boolean(navigator.clipboard), () => false);
  const onShare = async () => {
    const url = window.location.href;
    if (typeof navigator.share === "function") {
      await navigator.share({ title, url }).catch(() => undefined);
      return;
    }
    await navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => undefined,
    );
  };
  return (
    <div className="flex gap-2 print:hidden">
      <a href={`${path}/pdf`} rel="nofollow" className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-forest-900 px-5 font-semibold text-white hover:bg-forest-700">
        <Download className="size-5" aria-hidden="true" />
        {download}
      </a>
      {canShare && (
        <button type="button" onClick={onShare} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white px-5 font-semibold text-forest-900 ring-1 ring-line hover:bg-mint-50">
          {copied ? <Check className="size-5" aria-hidden="true" /> : <Share2 className="size-5" aria-hidden="true" />}
          <span aria-live="polite">{copied ? copiedLabel : share}</span>
        </button>
      )}
    </div>
  );
}
