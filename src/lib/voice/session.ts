import type { VoicePrefs } from "./prefs";
import { speechFor } from "./speech";
import { isEcho, isGoodbye, isQuestion, isRepeat, tidy } from "./transcript";

/**
 * One open voice conversation: when it listens, sends, waits and speaks. It
 * knows no React, no browser and no AI service; those are handed in, so every
 * step can be tested without a microphone. Two rules hold everywhere: it
 * never listens while it speaks, and only accepted words are asked.
 */

export type Phase = "ready" | "permission" | "listening" | "hearing" | "review" | "thinking" | "lookup" | "speaking" | "interrupted" | "error" | "offline" | "quota";
export type VoiceProblem = "denied" | "no_mic" | "mic_busy" | "mic_lost" | "unsupported" | "language" | "no_speech" | "unclear" | "network" | "no_voice" | "voice_failed" | "answer_failed" | "offline" | "quota" | "resting" | "hidden";

export type HearEvents = {
  /** The microphone is open. measured: its level can be read. */
  onOpen: (measured: boolean) => void;
  /** Everything heard so far; settled is the part that will not change any more. */
  onWords: (all: string, settled: string) => void;
  /** Called once, at the end. confidence is null when the browser gives none. */
  onEnd: (r: { text: string; confidence: number | null; problem?: VoiceProblem }) => void;
};
export type Hearing = { /** Take what was said so far. */ finish: () => void; /** Throw it away. */ cancel: () => void };
export type Ears = { supported: () => boolean; listen: (lang: string, on: HearEvents) => Hearing };
export type Mouth = {
  supported: () => boolean;
  hasTamil: () => boolean;
  /** Must be called in a press, or some phones stay silent later. */
  unlock: () => void;
  speak: (pieces: string[], o: { language: "en" | "ta"; voice: string; rate: number; volume: number }, on: { onEnd: () => void; onFail: () => void }) => void;
  stop: () => void;
};
export type FinishedAnswer = { id: string; text: string; status: "answered" | "stopped" | "failed"; unmatched: readonly string[]; code?: string };
export type Deps = {
  ears: Ears;
  mouth: Mouth;
  prefs: () => VoicePrefs;
  /** Sends a question into the shared conversation. */
  ask: (question: string) => void;
  /** Stops an answer being written. */
  stopAnswer: () => void;
  /** True when the words were a command to open a page and were dealt with. */
  command: (words: string) => Promise<boolean>;
  now?: () => number;
};
export type Snapshot = {
  phase: Phase;
  /** Words on their way in, or waiting to be sent. */
  words: string;
  settled: string;
  /** When the waiting words are sent by themselves; null: only on a press. */
  sendsAt: number | null;
  muted: boolean;
  measured: boolean;
  problem: VoiceProblem | null;
  canReplay: boolean;
};

export const SEND_AFTER_MS = 2200;
const LISTEN_AGAIN_MS = 450;
const INTERRUPTED_MS = 900;
/** Quiet turns in a row before hands-free conversation rests. */
const QUIET_TURNS = 2;
/** Below this the words wait for a press. */
const SURE = 0.45;

export class VoiceSession {
  private s: Snapshot = { phase: "ready", words: "", settled: "", sendsAt: null, muted: false, measured: false, problem: null, canReplay: false };
  private subs = new Set<() => void>();
  private hearing: Hearing | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up at every new step, so a late event of an old one does nothing. */
  private step = 0;
  private quiet = 0;
  private asked: { text: string; at: number } | null = null;
  private spoken: { text: string; at: number } | null = null;
  private last: FinishedAnswer | null = null;
  private waiting = false;
  private closed = false;
  private online = true;
  /** Hands-free goes on only from a turn that began with the person's voice. */
  private talking = false;

  constructor(private readonly d: Deps) {}

  readonly subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };
  readonly snapshot = () => this.s;
  private set(part: Partial<Snapshot>) {
    this.s = { ...this.s, ...part };
    for (const f of this.subs) f();
  }
  private now = () => (this.d.now ?? Date.now)();
  /** Ends whatever was going on, and gives the number of the new step. */
  private next() {
    clearTimeout(this.timer);
    this.hearing?.cancel();
    this.hearing = null;
    if (this.s.phase === "speaking") this.heardOwnVoice();
    this.d.mouth.stop();
    return ++this.step;
  }
  private heardOwnVoice() {
    if (this.spoken) this.spoken = { ...this.spoken, at: this.now() };
  }
  private later(ms: number, f: () => void) {
    clearTimeout(this.timer);
    const step = this.step;
    this.timer = setTimeout(() => step === this.step && !this.closed && f(), ms);
  }
  private rest(phase: Phase = "ready", problem: VoiceProblem | null = null) {
    this.set({ phase: this.online ? phase : "offline", problem: this.online ? problem : "offline", words: "", settled: "", sendsAt: null, measured: false });
  }

  /** From a press: starts listening, and stops a voice that is speaking. */
  listen() {
    this.quiet = 0;
    this.talking = true;
    this.d.mouth.unlock();
    if (this.waiting) this.stopAnswer();
    this.open();
  }
  private open() {
    if (this.closed) return;
    this.next();
    if (!this.online) return this.rest();
    if (!this.d.ears.supported()) return this.rest("error", "unsupported");
    const step = this.step;
    const live = () => step === this.step && !this.closed;
    this.set({ phase: "permission", words: "", settled: "", sendsAt: null, problem: null, measured: false });
    this.hearing = this.d.ears.listen(this.d.prefs().hearIn, {
      onOpen: (measured) => live() && this.set({ phase: "listening", measured }),
      onWords: (all, settled) => live() && this.set({ phase: "listening", words: all, settled }),
      onEnd: (r) => {
        if (!live()) return;
        this.hearing = null;
        this.heard(r);
      },
    });
  }
  /** Stop listening and use what was said. */
  finish() {
    if (this.s.phase !== "listening" && this.s.phase !== "permission") return;
    this.set({ phase: "hearing", measured: false });
    this.hearing?.finish();
  }

  private heard({ text, confidence, problem }: { text: string; confidence: number | null; problem?: VoiceProblem }) {
    const words = tidy(text);
    const now = this.now();
    this.set({ measured: false });
    if (problem && problem !== "no_speech" && !words) return this.rest("error", problem);
    if (words && (isEcho(words, this.spoken, now) || isRepeat(words, this.asked, now))) return this.quietTurn();
    if (!words || problem === "no_speech") return this.quietTurn();
    if (isGoodbye(words)) {
      this.talking = false;
      return this.rest();
    }
    if (!isQuestion(words)) return this.quietTurn("unclear");
    this.quiet = 0;
    const wait = this.d.prefs().check || (confidence !== null && confidence > 0 && confidence < SURE);
    this.set({ phase: "review", words, settled: words, sendsAt: wait ? null : now + SEND_AFTER_MS, problem: null });
    if (!wait) this.later(SEND_AFTER_MS, () => this.send());
  }
  private quietTurn(problem: VoiceProblem = "no_speech") {
    this.quiet++;
    if (this.handsFree() && this.quiet < QUIET_TURNS) {
      this.rest();
      return this.later(LISTEN_AGAIN_MS, () => this.open());
    }
    const resting = this.handsFree();
    this.talking = false;
    this.rest(resting ? "ready" : "error", resting ? "resting" : problem);
  }
  private handsFree = () => this.talking && this.d.prefs().handsFree;

  /** The person is changing the words, so they are not sent by themselves any more. */
  edit(words: string) {
    if (this.s.phase !== "review") return;
    clearTimeout(this.timer);
    this.set({ words, settled: words, sendsAt: null });
  }
  /** Throws the words away. */
  discard() {
    this.next();
    this.talking = false;
    this.rest();
  }
  send() {
    if (this.s.phase !== "review") return;
    const words = tidy(this.s.words);
    if (words) void this.ask(words);
  }
  /** Asks written or accepted words. Words sent twice in a moment are asked once. */
  async ask(words: string) {
    const q = tidy(words);
    if (!q || this.waiting || this.closed || !this.online) return;
    if (isRepeat(q, this.asked, this.now())) return this.rest();
    const step = this.next();
    this.asked = { text: q, at: this.now() };
    this.set({ phase: "thinking", words: q, settled: q, sendsAt: null, problem: null });
    const done = await this.d.command(q).catch(() => false);
    if (step !== this.step || this.closed) return;
    if (done) {
      this.talking = false;
      return this.rest();
    }
    this.waiting = true;
    this.d.ask(q);
  }

  /** The answer is being written: a lookup is running, or not. */
  progress(reading: boolean) {
    if (!this.waiting || (this.s.phase !== "thinking" && this.s.phase !== "lookup")) return;
    const phase = reading ? "lookup" : "thinking";
    if (phase !== this.s.phase) this.set({ phase });
  }
  /**
   * The whole answer is there and was checked against the records. Only now
   * is it spoken: half a sentence could carry half a figure.
   */
  answered(m: FinishedAnswer) {
    if (this.closed || !this.waiting) return;
    this.waiting = false;
    if (m.status === "failed") {
      const quota = m.code === "free_limit";
      this.talking = false;
      return this.rest(quota ? "quota" : "error", quota ? "quota" : m.code === "network" ? "network" : "answer_failed");
    }
    this.last = m;
    this.set({ canReplay: Boolean(m.text) });
    if (m.status === "stopped" || !m.text) return this.rest();
    if (this.s.muted || !this.d.prefs().aloud) return this.afterSpeech();
    this.say(m);
  }
  private say(m: FinishedAnswer) {
    this.next();
    if (!this.d.mouth.supported()) return this.rest("ready", "voice_failed");
    const p = this.d.prefs();
    const speech = speechFor(m, this.d.mouth.hasTamil());
    if (speech.language === "ta" && !this.d.mouth.hasTamil()) return this.afterSpeech("no_voice");
    const step = this.step;
    const live = () => step === this.step && !this.closed;
    this.spoken = { text: speech.pieces.join(" "), at: this.now() };
    this.set({ phase: "speaking", words: "", settled: "", sendsAt: null, problem: null });
    this.d.mouth.speak(speech.pieces, { language: speech.language, voice: p.voices[speech.language], rate: p.rate, volume: p.volume }, {
      onEnd: () => {
        if (!live()) return;
        this.heardOwnVoice();
        this.afterSpeech();
      },
      onFail: () => live() && this.afterSpeech("voice_failed"),
    });
  }
  private afterSpeech(problem: VoiceProblem | null = null) {
    this.rest("ready", problem);
    // A moment of silence first, so the end of the sentence is not heard as a question.
    if (this.handsFree()) this.later(LISTEN_AGAIN_MS, () => this.open());
  }

  /** Stops the voice; the answer stays on the screen. */
  hush() {
    if (this.s.phase !== "speaking") return;
    this.next();
    this.talking = false;
    this.rest("interrupted");
    this.later(INTERRUPTED_MS, () => this.rest());
  }
  replay() {
    if (!this.last?.text || this.waiting) return;
    this.d.mouth.unlock();
    this.talking = false;
    this.say(this.last);
  }
  stopAnswer() {
    if (!this.waiting) return;
    this.waiting = false;
    this.d.stopAnswer();
    this.next();
    this.rest();
  }
  mute(muted: boolean) {
    this.set({ muted });
    if (muted && this.s.phase === "speaking") {
      this.next();
      this.afterSpeech();
    }
  }
  connection(online: boolean) {
    if (online === this.online) return;
    this.online = online;
    if (!online) {
      const busy = this.s.phase === "speaking";
      // What is being read out is already here. Everything else needs the connection.
      if (!busy) this.next();
      this.waiting = false;
      if (!busy) this.rest();
    } else if (this.s.phase === "offline") this.rest();
  }
  /** The page was hidden or the app left: the microphone closes at once. */
  leave() {
    if (this.s.phase === "permission") return; // The browser's own question can cover the page.
    if (["listening", "hearing"].includes(this.s.phase)) {
      this.next();
      this.talking = false;
      return this.rest("ready", "hidden");
    }
    // Words nobody is looking at are not asked by themselves.
    if (this.s.phase === "review") this.edit(this.s.words);
    if (this.s.phase === "speaking") this.hush();
    this.talking = false;
  }
  /** Closes the microphone and the voice for good. */
  close() {
    this.next();
    this.waiting = false;
    this.closed = true;
  }
  /** Opens again after close, as React does when it mounts a screen twice in development. */
  resume() {
    if (!this.closed) return;
    this.closed = false;
    this.rest();
  }
}
