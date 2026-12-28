"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PageLink } from "@/lib/ai/types";
import { createEars, createMouth } from "@/lib/voice/browser";
import { readPrefs, writePrefs, type VoicePrefs } from "@/lib/voice/prefs";
import { VoiceSession } from "@/lib/voice/session";
import { call } from "./api";
import type { Chat } from "./useChat";

type Command = { kind: "go"; name: string; page: PageLink } | { kind: "refused"; name: string } | { kind: "none" };

type Now = { chat: Chat; prefs: VoicePrefs; open: (href: string) => void };

/** The session with its browser parts. Kept outside React, which only tells it what is on the screen now. */
function createVoice(slug: string, first: Now, tell: (notice: string) => void) {
  let now = first;
  let queued: string | null = null;
  /** Goes up with each word spoken, for the orb. */
  const words = { current: 0 };
  const ears = createEars();
  const session = new VoiceSession({
    ears,
    mouth: createMouth(() => void words.current++),
    prefs: () => now.prefs,
    ask: (q) => {
      // An answer that was just stopped may still be closing.
      if (now.chat.writing) queued = q;
      else now.chat.ask(q);
    },
    stopAnswer: () => {
      queued = null;
      now.chat.stop();
    },
    command: async (said) => {
      tell("");
      const c = await call<Command>(slug, "navigate", { words: said.slice(0, 200) });
      if (c.kind === "none") return false;
      tell(c.kind === "go" ? `Opening ${c.name}` : `Your role cannot open ${c.name}. Ask the owner if you need it.`);
      if (c.kind === "go") now.open(c.page.href);
      return true;
    },
  });
  return {
    ears,
    session,
    words,
    update: (next: Partial<Now>) => {
      now = { ...now, ...next };
    },
    agreed: () => now.prefs.agreed,
    /** Asks what waited for the chat to be free. True when there was something. */
    askQueued: () => {
      const q = queued;
      queued = null;
      if (q) now.chat.ask(q);
      return Boolean(q);
    },
  };
}

/** Joins one voice session to the conversation on the screen. Everything asked goes through the same chat as typed questions. */
export function useVoice(slug: string, chat: Chat, start: boolean) {
  const router = useRouter();
  const [prefs, setPrefs] = useState<VoicePrefs>(readPrefs);
  /** What became of a command to open a page. */
  const [notice, setNotice] = useState("");
  const [voice] = useState(() => createVoice(slug, { chat, prefs, open: (href) => router.push(href) }, setNotice));
  const { session } = voice;
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => voice.update({ chat, prefs, open: (href) => router.push(href) }));

  useEffect(() => {
    session.resume();
    const left = () => document.hidden && session.leave();
    const gone = () => session.leave();
    const line = () => session.connection(navigator.onLine);
    line();
    document.addEventListener("visibilitychange", left);
    window.addEventListener("pagehide", gone);
    window.addEventListener("online", line);
    window.addEventListener("offline", line);
    // The press that opened voice mode was on a microphone, so it begins to listen.
    const begin = start && voice.agreed() ? setTimeout(() => session.listen(), 0) : undefined;
    return () => {
      clearTimeout(begin);
      document.removeEventListener("visibilitychange", left);
      window.removeEventListener("pagehide", gone);
      window.removeEventListener("online", line);
      window.removeEventListener("offline", line);
      session.close();
    };
  }, [session, voice, start]);

  // Follows the answer, and hands it over once it is complete.
  const wrote = useRef(false);
  const last = chat.messages.at(-1);
  useEffect(() => {
    if (chat.writing) {
      wrote.current = true;
      session.progress(last?.steps?.some((s) => s.state === "running") ?? false);
      return;
    }
    if (voice.askQueued()) {
      wrote.current = false;
      return;
    }
    if (!wrote.current) return;
    wrote.current = false;
    if (last?.role === "assistant" && last.status !== "writing") session.answered({ id: last.id, text: last.text, status: last.status, unmatched: last.unmatched, ...(last.error ? { code: last.error.code } : {}) });
  }, [chat.writing, last, session, voice]);

  return {
    state,
    session,
    meter: voice.ears,
    words: voice.words,
    prefs,
    notice,
    change: (part: Partial<VoicePrefs>) => {
      const next = { ...prefs, ...part };
      setPrefs(next);
      // The session reads this at once, even before the next render.
      voice.update({ prefs: next });
      writePrefs(next);
    },
  };
}
