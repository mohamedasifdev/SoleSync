"use client";

import { ArrowUp, Keyboard, MessagesSquare, Mic, RotateCcw, SlidersHorizontal, Square, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Opening } from "@/lib/ai/service";
import { MAX_QUESTION } from "@/lib/ai/types";
import { cn } from "@/lib/cn";
import type { Meter } from "@/lib/voice/browser";
import { inWords, PHASES, PROBLEMS } from "@/lib/voice/messages";
import { HEAR_IN } from "@/lib/voice/prefs";
import { SEND_AFTER_MS, type Phase } from "@/lib/voice/session";
import { Reply } from "./Chat";
import Strands from "./Strands";
import type { Chat } from "./useChat";
import { useVoice } from "./useVoice";
import { VoiceNotice } from "./VoiceNotice";
import { VoiceSettings } from "./VoiceSettings";

/** How lively the orb is on its own. While the microphone is measured, the real level takes over. */
const ENERGY: Record<Phase, number> = { ready: 0.12, permission: 0.2, listening: 0.3, hearing: 0.4, review: 0.2, thinking: 0.5, lookup: 0.6, speaking: 0.4, interrupted: 0.05, error: 0.05, offline: 0, quota: 0 };
const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-300";
const round = cn("inline-flex size-11 shrink-0 items-center justify-center rounded-full text-mint-100 transition-colors hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-40", ring);

/**
 * Speaking with the assistant. It shows the same conversation as the written
 * chat and asks through it, so one can go on where the other stopped.
 */
export function VoiceMode({ slug, opening, chat, start, onClose }: { slug: string; opening: Opening; chat: Chat; /** Listen at once. */ start: boolean; onClose: () => void }) {
  const v = useVoice(slug, chat, start);
  const { state: s, session, prefs } = v;
  const [settings, setSettings] = useState(false);
  const [typing, setTyping] = useState(false);
  const [noOrb, setNoOrb] = useState(false);
  const tamil = prefs.hearIn === "ta-IN";
  const lang = tamil ? "ta" : "en";
  const at = chat.messages.findLastIndex((m) => m.role === "user");
  const question = at >= 0 ? chat.messages[at] : null;
  const answer = at >= 0 ? chat.messages.slice(at + 1).findLast((m) => m.role === "assistant") : undefined;
  const busy = s.phase === "thinking" || s.phase === "lookup";
  const listening = s.phase === "listening" || s.phase === "permission" || s.phase === "hearing";
  const shown = Boolean(question) || chat.loading;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [question?.id]);

  const openSettings = () => {
    // Nothing goes on behind the settings: the microphone closes and the voice stops.
    if (listening || s.phase === "review") session.discard();
    else session.hush();
    setSettings(true);
  };
  const main: { label: string; icon: typeof Mic; run: () => void; off?: boolean } =
    s.phase === "review" ? { label: "Ask", icon: ArrowUp, run: () => session.send(), off: !s.words.trim() }
    : listening ? { label: "Finish speaking", icon: Square, run: () => session.finish(), off: s.phase !== "listening" }
    : busy ? { label: "Stop answering", icon: Square, run: () => session.stopAnswer() }
    : { label: s.phase === "speaking" ? "Interrupt and speak" : "Speak", icon: Mic, run: () => session.listen(), off: s.phase === "offline" };
  const Icon = main.icon;

  return (
    <section aria-label="Voice" data-phase={s.phase} className="@container h-full min-h-0 bg-forest-950 text-white">
      <div className="flex h-full min-h-0 flex-col @2xl:flex-row">
        <div className={cn("flex min-h-0 flex-col bg-[radial-gradient(ellipse_at_50%_35%,var(--color-forest-800),transparent_65%)]", shown ? "shrink-0 @2xl:w-[44%]" : "flex-1")}>
          <div className="flex items-center gap-0.5 p-2">
            <label className="min-w-0">
              <span className="sr-only">I will speak in</span>
              <select
                value={prefs.hearIn}
                disabled={listening}
                onChange={(e) => v.change({ hearIn: e.target.value as typeof prefs.hearIn })}
                className={cn("h-11 max-w-full rounded-full bg-white/8 ps-3 pe-1 text-sm font-semibold text-white ring-1 ring-white/15 disabled:opacity-60 [&>option]:text-ink", ring)}
              >
                {HEAR_IN.map((h) => (
                  <option key={h.value} value={h.value}>
                    {h.value === "ta-IN" ? "தமிழ் / Thunglish" : "English"}
                  </option>
                ))}
              </select>
            </label>
            <span className="flex-1" />
            <button type="button" onClick={() => session.mute(!s.muted)} aria-pressed={s.muted} aria-label="Mute the voice" title={s.muted ? "The voice is muted" : "Mute the voice"} className={cn(round, s.muted && "bg-white/15 text-white")}>
              {s.muted ? <VolumeX className="size-5" aria-hidden="true" /> : <Volume2 className="size-5" aria-hidden="true" />}
            </button>
            <button type="button" onClick={openSettings} aria-label="Voice settings" title="Voice settings" className={round}>
              <SlidersHorizontal className="size-5" aria-hidden="true" />
            </button>
            <button type="button" onClick={onClose} aria-label="Back to the written chat" title="Back to the written chat" className={round}>
              <MessagesSquare className="size-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-4 pb-4 text-center">
            {!prefs.agreed ? (
              <VoiceNotice
                onAgree={() => {
                  v.change({ agreed: true });
                  session.listen();
                }}
                onType={onClose}
              />
            ) : (
              <>
                <div aria-hidden="true" className={cn("aspect-square shrink-0 transition-[width] duration-500 motion-reduce:transition-none", shown ? "w-32 @2xl:w-[min(18rem,38dvh,90%)]" : "w-[min(20rem,40dvh,80%)]")}>
                  {noOrb ? (
                    <div className="m-[8%] size-[84%] rounded-full bg-[radial-gradient(circle_at_50%_60%,var(--color-mint-200),var(--color-mint-500)_30%,var(--color-forest-800)_65%,var(--color-forest-950))] ring-1 ring-mint-300/40" />
                  ) : (
                    <Strands energy={ENERGY[s.phase]} level={s.measured ? v.meter.level : undefined} words={v.words} speed={0.85} dispersion={0.25} interactive={false} clickPulse={false} maxDevicePixelRatio={1.5} opacity={s.phase === "offline" ? 0.45 : 1} onUnavailable={() => setNoOrb(true)} />
                  )}
                </div>
                <p role="status" lang={lang} className="text-xl font-bold text-white">
                  {inWords(PHASES[s.phase], prefs.hearIn)}
                  {s.muted && s.phase === "ready" && <span className="ms-2 text-sm font-semibold text-mint-200">{tamil ? "குரல் நிறுத்தப்பட்டுள்ளது" : "Voice muted"}</span>}
                </p>
                {s.measured && <Bars meter={v.meter} />}
                {s.phase === "listening" && (
                  <p lang={lang} className="min-h-7 max-w-lg text-lg leading-snug text-pretty" data-testid="heard">
                    <span className="text-white">{s.settled}</span> <span className="text-mint-200">{s.words.startsWith(s.settled) ? s.words.slice(s.settled.length).trim() : s.words}</span>
                  </p>
                )}
                {s.phase === "review" && <Review words={s.words} sendsAt={s.sendsAt} tamil={tamil} onEdit={(w) => session.edit(w)} onSend={() => session.send()} />}
                {s.problem && (
                  <p role="alert" lang={lang} className="max-w-md text-sm leading-relaxed text-mint-100">
                    {inWords(PROBLEMS[s.problem], prefs.hearIn)}
                  </p>
                )}
                {v.notice && !listening && <p role="status" className="max-w-md text-sm font-semibold text-mint-100">{v.notice}</p>}

                <div className="flex items-center justify-center gap-4 pt-1">
                  {listening || s.phase === "review" ? (
                    <button type="button" onClick={() => session.discard()} aria-label="Cancel" title="Cancel" className={cn(round, "ring-1 ring-white/20")}>
                      <X className="size-5" aria-hidden="true" />
                    </button>
                  ) : s.phase === "speaking" ? (
                    <button type="button" onClick={() => session.hush()} aria-label="Stop the voice" title="Stop the voice" className={cn(round, "ring-1 ring-white/20")}>
                      <Square className="size-4 fill-current" aria-hidden="true" />
                    </button>
                  ) : (
                    <button type="button" onClick={() => session.replay()} disabled={!s.canReplay || busy} aria-label="Say the answer again" title="Say the answer again" className={cn(round, "ring-1 ring-white/20")}>
                      <RotateCcw className="size-5" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={main.run}
                    disabled={main.off}
                    aria-label={main.label}
                    title={main.label}
                    className={cn("inline-flex size-18 items-center justify-center rounded-full bg-mint-300 text-forest-950 shadow-[0_0_0_8px_rgb(255_255_255/0.06)] transition-colors hover:bg-mint-200 disabled:opacity-50", ring, s.phase === "listening" && "bg-white hover:bg-mint-50")}
                  >
                    <Icon className={cn("size-7", Icon === Square && "size-6 fill-current")} aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => setTyping(!typing)} aria-expanded={typing} aria-label="Type a question" title="Type a question" className={cn(round, "ring-1 ring-white/20", typing && "bg-white/15 text-white")}>
                    <Keyboard className="size-5" aria-hidden="true" />
                  </button>
                </div>
                {s.phase === "listening" && (
                  <p className="flex items-center gap-2 text-xs text-mint-200">
                    <span className="size-2 rounded-full bg-mint-300" aria-hidden="true" /> The microphone is on
                  </p>
                )}
                {typing && <Typed disabled={busy || s.phase === "offline"} onAsk={(q) => void session.ask(q)} />}
                {!shown && s.phase === "ready" && (
                  <ul aria-label="Questions to start with" className="flex max-w-xl flex-wrap justify-center gap-2 pt-2">
                    {opening.suggestions.slice(0, 5).map((q) => (
                      <li key={q.text}>
                        <button type="button" onClick={() => void session.ask(q.text)} className={cn("min-h-11 rounded-full bg-white/8 px-4 py-2 text-sm text-mint-50 ring-1 ring-white/15 hover:bg-white/15", ring)}>
                          {q.text}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>

        {shown && (
          <div ref={scroller} tabIndex={0} role="region" aria-label="Question and answer" className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-t-3xl bg-canvas px-4 py-5 text-ink sm:px-6 @2xl:rounded-none">
            <div className="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-5">
              {question && (
                <p className="text-lg leading-snug font-bold break-words text-ink">
                  <span className="sr-only">You asked: </span>
                  {question.text}
                </p>
              )}
              {answer && <Reply m={answer} chat={chat} question={question?.id ?? null} last={false} canAsk={false} />}
              {!busy && at > 0 && (
                <button type="button" onClick={onClose} className="justify-self-start rounded text-sm font-semibold text-forest-800 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-mint-500">
                  See the whole conversation
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <VoiceSettings open={settings} onClose={() => setSettings(false)} prefs={prefs} change={v.change} />
    </section>
  );
}

const BARS = 24;
/** The microphone's own level, drawn from what it hears. Shown only where the browser lets it be measured. */
function Bars({ meter }: { meter: Meter }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const data = new Uint8Array(256);
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const bars = box.current?.children;
      if (!bars || !meter.bands(data)) return;
      // Each of the 256 values covers 31 Hz; voices live in the first four thousand.
      for (let i = 0; i < BARS; i++) (bars[i] as HTMLElement).style.transform = `scaleY(${Math.max(0.08, data[3 + i * 5] / 255)})`;
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [meter]);
  return (
    <div ref={box} aria-hidden="true" data-testid="mic-level" className="flex h-8 items-center gap-1">
      {Array.from({ length: BARS }, (_, i) => (
        <span key={i} className="h-full w-1 scale-y-[0.08] rounded-full bg-mint-300" />
      ))}
    </div>
  );
}

/** What was heard, to be put right before it is asked. */
function Review({ words, sendsAt, tamil, onEdit, onSend }: { words: string; sendsAt: number | null; tamil: boolean; onEdit: (w: string) => void; onSend: () => void }) {
  const id = useId();
  return (
    <div className="grid w-full max-w-lg gap-2">
      <label htmlFor={id} className="sr-only">
        What I heard. You can change it.
      </label>
      <textarea
        id={id}
        rows={2}
        value={words}
        maxLength={MAX_QUESTION}
        onFocus={() => onEdit(words)}
        onChange={(e) => onEdit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onSend();
        }}
        className="w-full resize-none rounded-2xl bg-white px-4 py-3 text-center text-lg leading-snug text-ink focus:outline-2 focus:outline-offset-2 focus:outline-mint-300"
      />
      {sendsAt ? (
        <>
          <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-white/15">
            <div className="voice-countdown h-full origin-left rounded-full bg-mint-300" style={{ animationDuration: `${SEND_AFTER_MS}ms` }} />
          </div>
          <p className="text-xs text-mint-200">{tamil ? "தானாக அனுப்பப்படும். மாற்ற, வார்த்தைகளைத் தட்டுங்கள்." : "It is asked by itself. Tap the words to change them."}</p>
        </>
      ) : (
        <p className="text-xs text-mint-200">{tamil ? "சரி பார்த்துவிட்டு அனுப்புங்கள்." : "Check the words, then press Ask."}</p>
      )}
    </div>
  );
}

function Typed({ disabled, onAsk }: { disabled: boolean; onAsk: (q: string) => void }) {
  const [text, setText] = useState("");
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || disabled) return;
    onAsk(text);
    setText("");
  };
  return (
    <form onSubmit={send} className="flex w-full max-w-lg gap-2">
      <input autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_QUESTION} aria-label="Your question" placeholder="Type your question" className="h-11 min-w-0 flex-1 rounded-full bg-white px-4 text-base text-ink placeholder:text-muted focus:outline-2 focus:outline-offset-2 focus:outline-mint-300 sm:text-sm" />
      <button type="submit" disabled={!text.trim() || disabled} aria-label="Ask the typed question" className={cn(round, "bg-mint-300 text-forest-950 hover:bg-mint-200 hover:text-forest-950")}>
        <ArrowUp className="size-5" aria-hidden="true" />
      </button>
    </form>
  );
}
