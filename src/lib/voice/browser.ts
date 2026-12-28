import type { Ears, HearEvents, Mouth, VoiceProblem } from "./session";

/**
 * The browser's own speech recognition, microphone and voices. Nothing here
 * costs anything or needs a key, and no sound passes through SoleSync: what
 * is recorded goes from the browser to the browser maker's service (Google
 * in Chrome, Microsoft in Edge, Apple in Safari) and only words come back.
 */

type Alternative = { transcript: string; confidence: number };
type ResultEvent = { results: ArrayLike<ArrayLike<Alternative> & { isFinal: boolean }> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: ResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  start: (track?: MediaStreamTrack) => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionClass = new () => Recognition;
const recognition = () => {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export type Listener = "Google" | "Microsoft" | "Apple" | "";
/** Whose service hears the sound, as far as the browser says who it is. */
export function listenerName(ua: string): Listener {
  if (/Edg\//.test(ua)) return "Microsoft";
  if (/Firefox\//.test(ua)) return "";
  if (/Chrome\/|CriOS\//.test(ua)) return /CriOS|OPR\/|SamsungBrowser/.test(ua) ? "" : "Google";
  return /Safari\//.test(ua) ? "Apple" : "";
}
/** Phones let only one listener use the microphone, so its level is not measured beside the recognition there. */
export const canMeasure = (ua: string) => /(Chrome|Edg)\//.test(ua) && !/Android|Mobile/.test(ua);

/** What a microphone or recognition error means to the person. */
export const problemOf = (error: string): VoiceProblem | null =>
  ({
    "not-allowed": "denied", "service-not-allowed": "denied", NotAllowedError: "denied", SecurityError: "denied",
    "audio-capture": "no_mic", NotFoundError: "no_mic", OverconstrainedError: "no_mic",
    NotReadableError: "mic_busy", AbortError: "mic_busy",
    network: "network", "language-not-supported": "language", "no-speech": "no_speech",
  } as Record<string, VoiceProblem>)[error] ?? null;

const QUIET_AFTER_WORDS_MS = 1500;
const QUIET_AT_START_MS = 9000;
const LONGEST_MS = 40_000;
/**
 * Edge 159 answers with empty words when it is handed a track at the usual
 * 48 kHz, and understands the same sound at 16 kHz. Chrome takes both.
 */
const HEARD_AT_HZ = 16_000;
/** Some browsers never report the end after stop(). */
const END_AFTER_STOP_MS = 2500;

/** The microphone's real level, read by the orb and the bars. Null whenever nothing is measured. */
export type Meter = { level: () => number | null; bands: (into: Uint8Array<ArrayBuffer>) => boolean };

export function createEars(): Ears & Meter {
  let analyser: AnalyserNode | null = null;
  let wave = new Uint8Array(0);
  const level = () => {
    if (!analyser) return null;
    analyser.getByteTimeDomainData(wave);
    let sum = 0;
    for (const v of wave) sum += ((v - 128) / 128) ** 2;
    // Speech sits around 0.02 to 0.2; the root brings quiet speech into sight.
    return Math.min(1, Math.sqrt(Math.sqrt(sum / wave.length)) * 1.6 * (sum / wave.length > 1e-5 ? 1 : 0));
  };
  const bands = (into: Uint8Array<ArrayBuffer>) => {
    if (!analyser) return false;
    analyser.getByteFrequencyData(into);
    return true;
  };

  const listen = (lang: string, on: HearEvents) => {
    let stream: MediaStream | null = null;
    let audio: AudioContext | null = null;
    /** What the recogniser is given: the microphone at the rate it understands. */
    let track: MediaStreamTrack | null = null;
    let r: Recognition | null = null;
    let ended = false;
    let finishing = false;
    let all = "";
    let settled = "";
    let confidence: number | null = null;
    let problem: VoiceProblem | undefined;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const longest = setTimeout(() => finish(), LONGEST_MS);

    const release = () => {
      clearTimeout(quiet);
      clearTimeout(longest);
      stream?.getTracks().forEach((t) => t.stop());
      track?.stop();
      stream = track = null;
      analyser = null;
      void audio?.close().catch(() => {});
      audio = null;
      if (r) r.onresult = r.onerror = r.onend = r.onstart = null;
    };
    const end = () => {
      if (ended) return;
      ended = true;
      const running = r;
      release();
      try {
        running?.abort();
      } catch {
        // It had ended by itself.
      }
      on.onEnd({ text: all, confidence, ...(problem ? { problem } : {}) });
    };
    const fail = (p: VoiceProblem) => {
      problem = p;
      end();
    };
    const finish = () => {
      if (ended || finishing) return;
      finishing = true;
      clearTimeout(quiet);
      try {
        r?.stop();
      } catch {
        return end();
      }
      quiet = setTimeout(end, r ? END_AFTER_STOP_MS : 0);
    };

    const begin = async () => {
      const Recognizer = recognition();
      if (!Recognizer) return fail("unsupported");
      const measured = canMeasure(navigator.userAgent) && Boolean(navigator.mediaDevices?.getUserMedia);
      if (measured) {
        try {
          const got = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
          if (ended) return got.getTracks().forEach((t) => t.stop());
          stream = got;
          got.getAudioTracks()[0].onended = () => fail("mic_lost");
          audio = new AudioContext({ sampleRate: HEARD_AT_HZ });
          const node = audio.createAnalyser();
          node.fftSize = 512;
          node.smoothingTimeConstant = 0.7;
          const out = audio.createMediaStreamDestination();
          const from = audio.createMediaStreamSource(got);
          from.connect(node);
          from.connect(out);
          // A browser that keeps the audio asleep would hand over silence; then the recogniser opens the microphone itself.
          await Promise.race([audio.resume().catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
          if (ended) return;
          track = audio.state === "running" ? out.stream.getAudioTracks()[0] : null;
          wave = new Uint8Array(node.fftSize);
          analyser = node;
        } catch (e) {
          if (ended) return;
          return fail(problemOf((e as DOMException).name) ?? "no_mic");
        }
      }
      if (ended || finishing) return end();
      r = new Recognizer();
      r.lang = lang;
      r.interimResults = true;
      r.maxAlternatives = 1;
      // Phones repeat earlier words in continuous mode, so there one sentence is taken at a time.
      r.continuous = measured;
      const open = () => {
        if (ended) return;
        on.onOpen(Boolean(analyser));
        clearTimeout(quiet);
        quiet = setTimeout(finish, QUIET_AT_START_MS);
      };
      r.onstart = open;
      r.onresult = (e) => {
        const parts = Array.from({ length: e.results.length }, (_, i) => e.results[i]);
        const join = (list: typeof parts) => list.map((p) => p[0]?.transcript ?? "").join(" ").replace(/\s+/g, " ").trim();
        settled = join(parts.filter((p) => p.isFinal));
        all = join(parts);
        const sure = parts.filter((p) => p.isFinal).map((p) => p[0].confidence).filter((c) => c > 0);
        confidence = sure.length ? Math.min(...sure) : null;
        on.onWords(all, settled);
        if (finishing) return;
        clearTimeout(quiet);
        quiet = setTimeout(finish, QUIET_AFTER_WORDS_MS);
      };
      r.onerror = (e) => {
        // "aborted" is our own doing. An error after the words are there changes nothing.
        if (e.error !== "aborted" && !all) problem = problemOf(e.error) ?? "unclear";
      };
      r.onend = end;
      try {
        // Newer Chrome and Edge listen to the very microphone that is being measured.
        if (track) r.start(track);
        else r.start();
      } catch {
        fail("unclear");
      }
    };
    void begin();
    return {
      finish,
      cancel: () => {
        if (ended) return;
        ended = true;
        const running = r;
        release();
        try {
          running?.abort();
        } catch {
          // It had ended by itself.
        }
      },
    };
  };
  return { supported: () => recognition() !== null, listen, level, bands };
}

// --- Voices -------------------------------------------------------------------------------

export type VoiceInfo = { id: string; name: string; lang: string; /** Speaks without sending the text anywhere. */ local: boolean };
const isLang = (lang: string, l: "en" | "ta") => new RegExp(`^${l}([-_]|$)`, "i").test(lang);

/** The voice asked for, or the best for an Indian shop: Tamil of India, English of India, any other. */
export function pickVoice<T extends { voiceURI: string; lang: string; name: string; default?: boolean }>(voices: readonly T[], language: "en" | "ta", wanted: string): T | null {
  const fit = voices.filter((v) => isLang(v.lang, language));
  const score = (v: T) => (v.voiceURI === wanted ? 100 : 0) + (/[-_]IN/i.test(v.lang) ? 10 : 0) + (/natural|neural|google/i.test(v.name) ? 3 : 0) + (v.default ? 1 : 0);
  return fit.sort((a, b) => score(b) - score(a))[0] ?? null;
}

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);
export const listVoices = (): VoiceInfo[] =>
  (synth()?.getVoices() ?? []).filter((v) => isLang(v.lang, "en") || isLang(v.lang, "ta")).map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang.replace("_", "-"), local: v.localService }));
/** Browsers fill the list late, and more than once. */
export function onVoices(f: () => void) {
  const s = synth();
  s?.addEventListener?.("voiceschanged", f);
  return () => s?.removeEventListener?.("voiceschanged", f);
}

/** A voice that says nothing for this long has failed. */
const SILENT_MS = 8000;

export function createMouth(onWord: () => void): Mouth {
  let turn = 0;
  let watch: ReturnType<typeof setTimeout> | undefined;
  // Chrome drops an utterance that nothing refers to, and its end is then never reported.
  let kept: SpeechSynthesisUtterance[] = [];
  const stop = () => {
    turn++;
    clearTimeout(watch);
    kept = [];
    synth()?.cancel();
  };
  return {
    supported: () => synth() !== null,
    hasTamil: () => pickVoice(synth()?.getVoices() ?? [], "ta", "") !== null,
    unlock: () => {
      const s = synth();
      if (!s || s.speaking) return;
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      s.speak(u);
    },
    speak: (pieces, o, on) => {
      stop();
      const s = synth();
      const mine = turn;
      if (!s || !pieces.length) return on.onFail();
      const voice = pickVoice(s.getVoices(), o.language, o.voice);
      let over = false;
      const over_ = (f: () => void) => {
        if (over || mine !== turn) return;
        over = true;
        clearTimeout(watch);
        f();
      };
      const alive = () => {
        clearTimeout(watch);
        // The longest piece takes about 25 seconds at the slowest speed.
        watch = setTimeout(() => over_(on.onFail), 45_000);
      };
      kept = pieces.map((text, i) => {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = voice?.lang ?? (o.language === "ta" ? "ta-IN" : "en-IN");
        if (voice) u.voice = voice;
        u.rate = o.rate;
        u.volume = o.volume;
        u.onstart = () => mine === turn && (alive(), onWord());
        u.onboundary = () => mine === turn && onWord();
        u.onerror = (e) => {
          if (e.error !== "canceled" && e.error !== "interrupted") over_(on.onFail);
        };
        if (i === pieces.length - 1) u.onend = () => over_(on.onEnd);
        return u;
      });
      watch = setTimeout(() => {
        over_(() => {
          s.cancel();
          on.onFail();
        });
      }, SILENT_MS);
      if (s.paused) s.resume();
      for (const u of kept) s.speak(u);
    },
    stop,
  };
}
