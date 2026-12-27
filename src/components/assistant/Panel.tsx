"use client";

import { Maximize2, MessageSquarePlus, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { secondarySmall } from "@/components/workspace/styles";
import type { Opening } from "@/lib/ai/service";
import { call } from "./api";
import { Chat } from "./Chat";
import { Closed } from "./Closed";
import { useChat } from "./useChat";

/** The assistant at the side of a page; the whole screen on a phone. The conversation stays while the person moves through pages. */
export function Panel({ slug, open, onClose }: { slug: string; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const path = usePathname();
  const [opening, setOpening] = useState<Opening | null>(null);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const chat = useChat(slug, null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // Permissions and settings can have changed since the last time, so they are asked for at every opening.
  useEffect(() => {
    if (!open) return;
    let gone = false;
    call<Opening>(slug, "open").then(
      (o) => !gone && (setOpening(o), setError("")),
      (e: Error) => !gone && setError(e.message),
    );
    return () => {
      gone = true;
    };
  }, [open, slug, tries]);
  // Following a link in a card shows that page, not the panel over it.
  const from = useRef(path);
  useEffect(() => {
    if (from.current !== path) onClose();
    from.current = path;
  }, [path, onClose]);

  const icon = "inline-flex size-10 items-center justify-center rounded-full text-muted hover:bg-mint-50 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500";
  return (
    <dialog
      ref={ref}
      aria-label="AI assistant"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-0 ms-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-canvas p-0 text-ink shadow-[var(--shadow-lift)] backdrop:bg-forest-950/40 sm:w-[30rem] sm:rounded-s-3xl"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-1 border-b border-line bg-white/80 py-2 ps-5 pe-2">
          <h2 className="min-w-0 flex-1 truncate font-bold text-ink">{chat.title || "AI assistant"}</h2>
          {chat.messages.length > 0 && (
            <button type="button" onClick={chat.fresh} aria-label="New conversation" className={icon}>
              <MessageSquarePlus className="size-4.5" aria-hidden="true" />
            </button>
          )}
          <Link href={`/w/${slug}/assistant${chat.id ? `?c=${chat.id}` : ""}`} aria-label="Open the full page with history" className={icon}>
            <Maximize2 className="size-4.5" aria-hidden="true" />
          </Link>
          <button type="button" onClick={onClose} aria-label="Close" className={icon}>
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1">
          {error && !opening ? (
            <div role="alert" className="grid justify-items-start gap-3 p-6 text-sm">
              <p>{error}</p>
              <button type="button" onClick={() => setTries((n) => n + 1)} className={secondarySmall}>
                Try again
              </button>
            </div>
          ) : !opening ? (
            <div role="status" aria-label="Loading" className="flex h-full items-center justify-center">
              <LatticeLoader className="size-8 text-mint-600" />
            </div>
          ) : opening.state === "off" || opening.state === "role" ? (
            <Closed slug={slug} state={opening.state} canManage={opening.canManage} />
          ) : (
            <Chat slug={slug} opening={opening} chat={chat} />
          )}
        </div>
      </div>
    </dialog>
  );
}
