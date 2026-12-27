"use client";

import { Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";

/** Opens the assistant beside any page. Its code and its data are fetched on the first press. */
const Panel = dynamic(() => import("./Panel").then((m) => m.Panel), { ssr: false });

export function AssistantLauncher({ slug }: { slug: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [wanted, setWanted] = useState(false);
  if (path.startsWith(`/w/${slug}/assistant`)) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setWanted(true);
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-label="Ask the AI assistant"
        title="Ask the AI assistant"
        className="hidden size-10 shrink-0 items-center justify-center gap-2 rounded-full bg-white text-sm font-semibold text-forest-900 ring-1 ring-line transition-colors hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500 min-[26rem]:inline-flex xl:w-auto xl:px-4"
      >
        <Sparkles className="size-4.5 text-forest-700" aria-hidden="true" />
        <span className="hidden xl:inline">Ask</span>
      </button>
      {wanted && <Panel slug={slug} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
