"use client";

import { AudioLines, History as HistoryIcon, MessageSquarePlus, Settings2 } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/inventory/kit";
import { secondarySmall } from "@/components/workspace/styles";
import type { Opening } from "@/lib/ai/service";
import { cn } from "@/lib/cn";
import { Chat } from "./Chat";
import { History, useHistory } from "./History";
import { useChat, type Loaded } from "./useChat";

/** Fetched when voice is first opened. */
const VoiceMode = dynamic(() => import("./VoiceMode").then((m) => m.VoiceMode), { ssr: false });

export function AssistantPage({ slug, opening, initial, voice = false }: { slug: string; opening: Opening; initial: Loaded | null; /** Begin in voice mode; the microphone still waits for a press. */ voice?: boolean }) {
  const history = useHistory(slug, opening.history);
  const chat = useChat(slug, initial, history.touch);
  const [list, setList] = useState(false);
  const maySpeak = opening.voice && opening.state === "ready";
  /** A number is the conversation whose microphone button was pressed: only there it listens at once. */
  const [speaking, setSpeaking] = useState<"no" | "open" | number>(voice && maySpeak ? "open" : "no");
  // The address follows the conversation, so reloading or sharing the tab with oneself opens it again.
  useEffect(() => {
    const url = `/w/${slug}/assistant${chat.id ? `?c=${chat.id}` : ""}`;
    if (location.pathname.endsWith("/assistant") && location.pathname + location.search !== url) window.history.replaceState(null, "", url);
  }, [chat.id, slug]);
  const title = history.page.rows.find((r) => r.id === chat.id)?.title ?? chat.title;
  const panel = (
    <History
      history={history}
      current={chat.id}
      retentionDays={opening.retentionDays}
      onOpen={(id) => {
        setList(false);
        if (id !== chat.id) void chat.open(id);
      }}
      onNew={() => {
        setList(false);
        chat.fresh();
      }}
      onGone={() => chat.fresh()}
    />
  );
  return (
    <div className="flex min-h-0 flex-1">
      <aside aria-label="Your conversations" className="hidden w-72 shrink-0 border-e border-line bg-mint-50/70 p-4 lg:block">
        {panel}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 sm:px-6">
          <h1 className="min-w-0 flex-1 truncate font-bold text-ink">{title || "AI assistant"}</h1>
          <button type="button" onClick={() => setList(true)} className={cn(secondarySmall, "lg:hidden")}>
            <HistoryIcon className="size-4" aria-hidden="true" /> History
          </button>
          <button type="button" onClick={chat.fresh} aria-label="New conversation" className={cn(secondarySmall, "size-9 px-0! lg:hidden")}>
            <MessageSquarePlus className="size-4" aria-hidden="true" />
          </button>
          {maySpeak && (
            <button type="button" onClick={() => setSpeaking(speaking === "no" ? "open" : "no")} aria-pressed={speaking !== "no"} className={cn(secondarySmall, "aria-pressed:bg-forest-900 aria-pressed:text-white")}>
              <AudioLines className="size-4" aria-hidden="true" /> Voice
            </button>
          )}
          {opening.canManage && (
            <Link href={`/w/${slug}/assistant/settings`} className={cn(secondarySmall, "max-sm:size-9 max-sm:px-0!")}>
              <Settings2 className="size-4" aria-hidden="true" />
              <span className="max-sm:sr-only">Settings and usage</span>
            </Link>
          )}
        </div>
        <div className="min-h-0 flex-1">
          {speaking === "no" ? <Chat slug={slug} opening={opening} chat={chat} onVoice={maySpeak ? () => setSpeaking(chat.shown) : undefined} /> : <VoiceMode key={chat.shown} slug={slug} opening={opening} chat={chat} start={speaking === chat.shown} onClose={() => setSpeaking("no")} />}
        </div>
      </div>
      <Dialog open={list} onClose={() => setList(false)} title="Your conversations" size="md">
        <div className="h-[60dvh]">{panel}</div>
      </Dialog>
    </div>
  );
}
