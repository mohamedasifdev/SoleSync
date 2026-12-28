"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { newRequestKey } from "@/components/inventory/kit";
import type { Block, ChatEvent, ChatMessage, ConversationRow, Insight } from "@/lib/ai/types";
import { AssistantError, call, chat } from "./api";

export type Step = { id: string; label: string; state: "running" | "done" | "failed" };
export type Shown = Omit<ChatMessage, "status"> & { status: ChatMessage["status"] | "writing"; blocks?: Block[]; steps?: Step[]; error?: { code: string; message: string } };
export type Loaded = ConversationRow & { messages: ChatMessage[]; earlier: number | null; busy: boolean };

const blank = (role: "user" | "assistant", text: string): Shown => ({ id: `new-${newRequestKey()}`, role, text, status: role === "user" ? "answered" : "writing", at: new Date().toISOString(), figures: false, unmatched: [], hidden: false });

/** One conversation on the screen: what is shown, and asking, stopping and trying again. */
export function useChat(slug: string, initial: Loaded | null, onChange?: (c: ConversationRow) => void) {
  const [id, setId] = useState<string | null>(initial?.id ?? null);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [messages, setMessages] = useState<Shown[]>(initial?.messages ?? []);
  const [earlier, setEarlier] = useState<number | null>(initial?.earlier ?? null);
  const [busyElsewhere, setBusyElsewhere] = useState(initial?.busy ?? false);
  const [writing, setWriting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Goes up whenever another conversation is shown, so late answers of the old one change nothing. */
  const turn = useRef(0);
  /** The same number for the screen: it changes when another conversation is shown, not when this one gets its id. */
  const [shown, setShown] = useState(0);
  const notify = useRef(onChange);
  useEffect(() => {
    notify.current = onChange;
  });
  useEffect(() => () => abort.current?.abort(), []);

  const run = useCallback(
    async (body: { question?: string; retry?: string }, conversationId: string | null) => {
      const mine = turn.current;
      const answer = blank("assistant", "");
      const question = body.question ? blank("user", body.question) : null;
      const alive = () => mine === turn.current;
      const patch = (f: (m: Shown) => Shown) => alive() && setMessages((all) => all.map((m) => (m.id === answer.id ? f(m) : m)));
      setError(null);
      setWriting(true);
      setBusyElsewhere(false);
      setMessages((all) => {
        const at = body.retry ? all.findIndex((m) => m.id === body.retry) : -1;
        return [...(at >= 0 ? all.slice(0, at + 1) : all), ...(question ? [question] : []), answer];
      });
      const stop = new AbortController();
      abort.current = stop;
      let conversation = conversationId;
      let name = "";
      const on = (e: ChatEvent) => {
        if (!alive()) return;
        if (e.type === "start") {
          conversation = e.conversationId;
          name = e.title;
          setId(e.conversationId);
          if (e.title) setTitle(e.title);
          if (question) setMessages((all) => all.map((m) => (m.id === question.id ? { ...m, id: e.questionId } : m)));
          notify.current?.({ id: e.conversationId, title: e.title, lastAt: new Date().toISOString() });
        } else if (e.type === "text") patch((m) => ({ ...m, text: m.text + e.delta }));
        else if (e.type === "block") patch((m) => ({ ...m, blocks: [...(m.blocks ?? []).filter((b) => !(b.kind === e.block.kind && b.id === e.block.id && JSON.stringify(b) === JSON.stringify(e.block))), e.block] }));
        else if (e.type === "tool") patch((m) => ({ ...m, steps: [...(m.steps ?? []).filter((x) => x.id !== e.id), { id: e.id, label: e.label, state: e.state }] }));
        else if (e.type === "done") patch((m) => ({ ...m, status: e.status, unmatched: e.unmatched }));
        else patch((m) => ({ ...m, status: "failed", error: { code: e.code, message: e.message } }));
      };
      try {
        await chat(slug, { ...body, requestId: newRequestKey(), ...(conversationId ? { conversationId } : {}) }, stop.signal, on);
      } catch (e) {
        if (stop.signal.aborted) patch((m) => (m.status === "writing" ? { ...m, status: "stopped" } : m));
        else patch((m) => ({ ...m, status: "failed", error: { code: e instanceof AssistantError ? e.code : "failed", message: e instanceof Error ? e.message : "" } }));
      } finally {
        if (abort.current === stop) abort.current = null;
        if (alive()) setWriting(false);
        if (alive() && conversation) notify.current?.({ id: conversation, title: name, lastAt: new Date().toISOString() });
      }
    },
    [slug],
  );

  const ask = (question: string) => {
    const q = question.trim();
    if (q && !writing) void run({ question: q }, id);
  };
  /** Answers a question again. One that never reached the server is simply sent. */
  const retry = (questionId: string) => {
    if (writing) return;
    const m = messages.find((x) => x.id === questionId);
    if (!m) return;
    if (id && !questionId.startsWith("new-")) return void run({ retry: questionId }, id);
    setMessages((all) => all.slice(0, all.findIndex((x) => x.id === questionId)));
    void run({ question: m.text }, id);
  };
  const stop = () => abort.current?.abort();

  const show = (c: Loaded | null) => {
    turn.current++;
    setShown(turn.current);
    abort.current?.abort();
    setWriting(false);
    setLoading(false);
    setError(null);
    setId(c?.id ?? null);
    setTitle(c?.title ?? "");
    setMessages(c?.messages ?? []);
    setEarlier(c?.earlier ?? null);
    setBusyElsewhere(c?.busy ?? false);
  };
  const open = async (conversationId: string) => {
    show(null);
    const mine = turn.current;
    setLoading(true);
    try {
      const c = await call<Loaded>(slug, "conversation", { id: conversationId });
      if (mine === turn.current) show(c);
    } catch (e) {
      if (mine !== turn.current) return;
      setLoading(false);
      setError((e as Error).message);
    }
  };
  const loadEarlier = async () => {
    if (!id || !earlier) return;
    const mine = turn.current;
    try {
      const c = await call<Loaded>(slug, "conversation", { id, before: earlier });
      if (mine !== turn.current) return;
      setMessages((all) => [...c.messages, ...all]);
      setEarlier(c.earlier);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  /** Reads the cards of an old answer again, with today's permissions. */
  const figures = async (messageId: string) => {
    const r = await call<{ blocks: Block[]; missing: number }>(slug, "figures", { id: messageId });
    setMessages((all) => all.map((m) => (m.id === messageId ? { ...m, blocks: r.blocks } : m)));
    return r;
  };
  /** The rule-based findings, which need no AI service and are not part of the conversation. */
  const insights = () => call<{ items: Insight[]; checked: string[]; asOf: string }>(slug, "insights");

  return { id, shown, title, setTitle, messages, earlier, writing, loading, error, busyElsewhere, ask, retry, stop, open, fresh: () => show(null), loadEarlier, figures, insights };
}
export type Chat = ReturnType<typeof useChat>;
