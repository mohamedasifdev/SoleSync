"use client";

import { AlertCircle, ArrowUp, Check, Copy, ListChecks, Lock, Mic, RotateCcw, Square, TriangleAlert, WifiOff } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { primarySmall, secondarySmall, smallButton } from "@/components/workspace/styles";
import type { Opening } from "@/lib/ai/service";
import { MAX_QUESTION, type Insight } from "@/lib/ai/types";
import { cn } from "@/lib/cn";
import { Answer } from "./Answer";
import { BlockCard, InsightsCard } from "./Cards";
import type { Chat as ChatState, Shown } from "./useChat";

const subscribe = (f: () => void) => {
  window.addEventListener("online", f);
  window.addEventListener("offline", f);
  return () => {
    window.removeEventListener("online", f);
    window.removeEventListener("offline", f);
  };
};
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

/** The conversation and the box to write in. Fills the height it is given. */
export function Chat({ slug, opening, chat, onVoice }: { slug: string; opening: Opening; chat: ChatState; /** Goes over to speaking. Missing where voice is not open to this person. */ onVoice?: () => void }) {
  const online = useOnline();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [found, setFound] = useState<{ items: Insight[]; checked: string[]; asOf: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const ready = opening.state === "ready";
  const empty = !chat.messages.length && !chat.loading && !chat.error;
  const last = chat.messages.at(-1);
  const unanswered = last?.role === "user" && !chat.writing && !chat.busyElsewhere ? last : null;

  // Follows the answer as it grows, unless the person has scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages, chat.loading]);

  const ask = (q: string) => {
    stick.current = true;
    setFound(null);
    chat.ask(q);
  };
  const check = async () => {
    setChecking(true);
    setCheckError("");
    try {
      setFound(await chat.insights());
    } catch (e) {
      setCheckError((e as Error).message);
    }
    setChecking(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scroller}
        onScroll={(e) => {
          const t = e.currentTarget;
          stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 80;
        }}
        className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6"
        tabIndex={0}
        role="region"
        aria-label="Conversation"
      >
        <div className="mx-auto grid max-w-3xl gap-6 py-6">
          {!ready && <NotConnected opening={opening} slug={slug} />}
          {chat.earlier && (
            <button type="button" onClick={() => void chat.loadEarlier()} className={cn(secondarySmall, "justify-self-center")}>
              Show earlier messages
            </button>
          )}
          {chat.loading && (
            <p role="status" className="flex items-center justify-center gap-3 py-16 text-sm text-muted">
              <LatticeLoader className="size-6 text-mint-600" /> Opening the conversation
            </p>
          )}
          {chat.error && <Problem text={chat.error} />}
          {empty && (
            <div className="grid gap-5 py-4 @2xl:py-10">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-balance text-ink">What would you like to know?</h2>
                <p className="mt-1.5 max-w-xl text-ink-soft">Ask in English, Tamil or Thunglish about stock, prices and sales, or how to do something in SoleSync. Answers come from your own records.</p>
              </div>
              <ul className="grid gap-2 @xl:grid-cols-2" aria-label="Questions to start with">
                {opening.suggestions.map((s) => (
                  <li key={s.text}>
                    <button
                      type="button"
                      disabled={!ready || !online || chat.writing}
                      onClick={() => ask(s.text)}
                      className="flex h-full min-h-14 w-full flex-col justify-center rounded-2xl bg-white px-4 py-2.5 text-start ring-1 ring-line transition-colors hover:bg-mint-50 hover:ring-mint-300 focus-visible:outline-2 focus-visible:outline-mint-500 disabled:pointer-events-none disabled:opacity-60"
                    >
                      <span className="text-xs text-muted">{s.group}</span>
                      <span className="text-sm font-semibold text-ink">{s.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {opening.canCheck && !found && (
                <button type="button" onClick={() => void check()} disabled={checking || !online} className={cn(secondarySmall, "h-10 justify-self-start")}>
                  {checking ? <LatticeLoader className="size-4" /> : <ListChecks className="size-4" aria-hidden="true" />}
                  {checking ? "Checking your records" : "Check what needs attention"}
                </button>
              )}
              {checkError && <Problem text={checkError} />}
              {found && <InsightsCard {...found} />}
            </div>
          )}
          {chat.messages.map((m, i) =>
            m.role === "user" ? (
              <div key={m.id} className="ms-auto max-w-[85%] rounded-3xl rounded-ee-lg bg-forest-900 px-4 py-2.5 text-white">
                <span className="sr-only">You asked: </span>
                <p className="break-words whitespace-pre-wrap">{m.text}</p>
              </div>
            ) : (
              <Reply key={m.id} m={m} chat={chat} question={chat.messages.slice(0, i).findLast((x) => x.role === "user")?.id ?? null} last={m === last} canAsk={ready && online} />
            ),
          )}
          {unanswered && !chat.loading && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
              This question was not answered.
              <button type="button" disabled={!ready || !online} onClick={() => chat.retry(unanswered.id)} className={secondarySmall}>
                <RotateCcw className="size-4" aria-hidden="true" /> Try again
              </button>
            </div>
          )}
          {chat.busyElsewhere && chat.id && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
              The answer is still being written in another window.
              <button type="button" onClick={() => void chat.open(chat.id!)} className={secondarySmall}>
                Look again
              </button>
            </div>
          )}
        </div>
      </div>
      <p className="sr-only" role="status">
        {chat.writing ? "The assistant is answering." : last?.role === "assistant" ? (last.status === "failed" ? "The answer failed." : "The answer is complete.") : ""}
      </p>
      <Composer online={online} ready={ready} writing={chat.writing} company={opening.company} onAsk={ask} onStop={chat.stop} onVoice={onVoice} />
    </div>
  );
}

const Problem = ({ text }: { text: string }) => (
  <p role="alert" className="flex items-start gap-2 rounded-2xl bg-critical-soft px-4 py-3 text-sm text-critical">
    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    {text}
  </p>
);

function NotConnected({ opening, slug }: { opening: Opening; slug: string }) {
  if (opening.state !== "not_configured") return null;
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-ink">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <p>
        <span className="font-bold">The assistant is not connected to an AI service yet.</span> Questions cannot be answered until the person who runs SoleSync adds a key. Reports and the attention check work without it.
        {opening.canManage && (
          <>
            {" "}
            <Link href={`/w/${slug}/assistant/settings`} className="font-semibold underline underline-offset-2">
              See the settings
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

export function Reply({ m, chat, question, last, canAsk }: { m: Shown; chat: ChatState; question: string | null; last: boolean; canAsk: boolean }) {
  const [copied, setCopied] = useState(false);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState("");
  const writing = m.status === "writing";
  const running = m.steps?.filter((s) => s.state === "running") ?? [];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.text.replace(/\*\*/g, ""));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNote("The browser did not allow copying. Select the text instead.");
    }
  };
  const again = async () => {
    setReading(true);
    setNote("");
    try {
      const r = await chat.figures(m.id);
      if (!r.blocks.length) setNote("There is nothing to show for this answer now.");
      else if (r.missing) setNote("Some of these figures can no longer be opened with your role.");
    } catch (e) {
      setNote((e as Error).message);
    }
    setReading(false);
  };
  const small = cn(smallButton, "px-2.5 text-ink-soft hover:bg-white hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500");
  if (m.hidden)
    return (
      <p className="flex items-start gap-2 text-sm text-muted">
        <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> This answer used information your role can no longer open, so it is hidden.
      </p>
    );
  return (
    <div className="grid min-w-0 gap-4">
      <span className="sr-only">The assistant answered:</span>
      {m.text && <Answer text={m.text} />}
      {writing && (
        <p className="flex items-center gap-2.5 text-sm text-muted">
          <LatticeLoader className="size-5 text-mint-600" />
          {running.length ? running.map((s) => s.label).join(", ") : m.text ? "Writing" : m.steps?.length ? "Reading the results" : "Thinking"}
        </p>
      )}
      {m.unmatched.length > 0 && (
        <p className="flex items-start gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            <span className="font-bold">Check before you use {m.unmatched.join(", ")}.</span> {m.unmatched.length === 1 ? "This figure is" : "These figures are"} not in the records that were read. Use the figures in the cards.
          </span>
        </p>
      )}
      {m.blocks?.map((b, i) => <BlockCard key={`${b.kind}-${b.id}-${i}`} block={b} />)}
      {m.error && <Problem text={m.error.message} />}
      {m.status === "stopped" && <p className="text-sm text-muted">Stopped before the answer was finished.</p>}
      {m.status === "failed" && !m.error && <p className="text-sm text-muted">This answer broke off.</p>}
      {!writing && (
        <div className="-mt-1 -ms-2.5 flex flex-wrap items-center gap-1">
          {m.text && (
            <button type="button" onClick={() => void copy()} className={small}>
              {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
              {copied ? "Copied" : "Copy"}
            </button>
          )}
          {m.figures && !m.blocks && (
            <button type="button" onClick={() => void again()} disabled={reading} className={small}>
              <ListChecks className="size-4" aria-hidden="true" />
              {reading ? "Reading" : "Show the figures as they are now"}
            </button>
          )}
          {last && question && m.error?.code !== "off" && m.error?.code !== "role" && (
            <button type="button" onClick={() => chat.retry(question)} disabled={!canAsk || chat.writing} className={small}>
              <RotateCcw className="size-4" aria-hidden="true" />
              {m.status === "answered" ? "Answer again" : "Try again"}
            </button>
          )}
          {note && <span className="px-2 text-sm text-muted">{note}</span>}
        </div>
      )}
    </div>
  );
}

function Composer({ online, ready, writing, company, onAsk, onStop, onVoice }: { online: boolean; ready: boolean; writing: boolean; company: string; onAsk: (q: string) => void; onStop: () => void; onVoice?: () => void }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  const usable = ready && online;
  const send = () => {
    if (!text.trim() || writing || !usable) return;
    onAsk(text);
    setText("");
  };
  const key = (e: KeyboardEvent) => {
    // While a Tamil keyboard is putting a letter together, Enter belongs to it.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };
  return (
    <div className="border-t border-line bg-white/90 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
      <div className="mx-auto max-w-3xl">
        {!online && (
          <p role="status" className="mb-2 flex items-start gap-2 text-sm text-ink">
            <WifiOff className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <span>The assistant needs the internet. Billing on a prepared counter keeps working. Your question stays here until you are back online.</span>
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          className="flex items-end gap-2 rounded-3xl bg-white p-1.5 ps-4 ring-1 ring-line focus-within:ring-2 focus-within:ring-mint-500"
        >
          <label htmlFor={id} className="sr-only">
            Your question
          </label>
          <textarea ref={box} id={id} rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} maxLength={MAX_QUESTION} disabled={!ready} placeholder={ready ? "Ask about your shop" : "Not connected yet"} className="max-h-40 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base text-ink placeholder:text-muted/80 focus:outline-none disabled:cursor-not-allowed sm:text-sm sm:leading-6" />
          {onVoice && !writing && (
            <button type="button" onClick={onVoice} disabled={!usable} aria-label="Speak instead" title="Speak instead" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-forest-800 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500 disabled:opacity-50">
              <Mic className="size-5" aria-hidden="true" />
            </button>
          )}
          {writing ? (
            <button type="button" onClick={onStop} className={cn(primarySmall, "size-11! shrink-0 px-0!")} aria-label="Stop answering">
              <Square className="size-3.5 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button type="submit" disabled={!text.trim() || !usable} className={cn(primarySmall, "size-11! shrink-0 px-0!")} aria-label="Ask">
              <ArrowUp className="size-5" aria-hidden="true" />
            </button>
          )}
        </form>
        <p className="mt-2 text-xs text-muted">
          Answers can be wrong; the cards show your records.{company && ` Your question and the figures it needs are sent to ${company}.`}
        </p>
      </div>
    </div>
  );
}
