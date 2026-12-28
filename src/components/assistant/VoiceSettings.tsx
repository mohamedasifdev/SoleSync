"use client";

import { Volume2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Dialog } from "@/components/inventory/kit";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { createMouth, listVoices, onVoices } from "@/lib/voice/browser";
import { HEAR_IN, type VoicePrefs } from "@/lib/voice/prefs";
import { hearsIt } from "./VoiceNotice";

const SAMPLE = { en: "Today's sales are 12,450 rupees from 9 bills.", ta: "இன்றைய விற்பனை பன்னிரண்டாயிரத்து நானூற்று ஐம்பது ரூபாய்." };

/** A person's own choices for speaking and listening, kept on this device. */
export function VoiceSettings({ open, onClose, prefs, change }: { open: boolean; onClose: () => void; prefs: VoicePrefs; change: (p: Partial<VoicePrefs>) => void }) {
  const [voices, setVoices] = useState(listVoices);
  const [mouth] = useState(() => createMouth(() => {}));
  const [failed, setFailed] = useState(false);
  useEffect(() => onVoices(() => setVoices(listVoices())), []);
  useEffect(() => {
    if (!open) mouth.stop();
    return () => mouth.stop();
  }, [open, mouth]);
  const of = (l: "en" | "ta") => voices.filter((v) => v.lang.toLowerCase().startsWith(l));
  const hear = (l: "en" | "ta") => {
    setFailed(false);
    mouth.speak([SAMPLE[l]], { language: l, voice: prefs.voices[l], rate: prefs.rate, volume: prefs.volume }, { onEnd: () => {}, onFail: () => setFailed(true) });
  };
  const pick = (l: "en" | "ta", label: string) => {
    const list = of(l);
    return (
      <div>
        <label htmlFor={`voice-${l}`} className="text-sm font-semibold text-ink">
          {label}
        </label>
        {list.length ? (
          <div className="mt-1.5 flex gap-2">
            <select id={`voice-${l}`} value={list.some((v) => v.id === prefs.voices[l]) ? prefs.voices[l] : ""} onChange={(e) => change({ voices: { ...prefs.voices, [l]: e.target.value } })} className={inputClass}>
              <option value="">Best one on this device</option>
              {list.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.lang}
                  {v.local ? "" : ", online"})
                </option>
              ))}
            </select>
            <button type="button" onClick={() => hear(l)} className={`${secondarySmall} h-11 shrink-0`}>
              <Volume2 className="size-4" aria-hidden="true" /> Try
            </button>
          </div>
        ) : (
          <p id={`voice-${l}`} className="mt-1 text-sm text-ink-soft">
            {l === "ta" ? "This browser has no Tamil voice, so Tamil answers stay on the screen. Microsoft Edge has two. On Android, add Tamil in the phone's text-to-speech settings." : "This browser has no English voice."}
          </p>
        )}
      </div>
    );
  };
  const slider = (key: "rate" | "volume", label: string, min: number, max: number, text: string) => (
    <label className="block text-sm font-semibold text-ink">
      <span className="flex justify-between">
        {label} <span className="font-normal text-muted tabular-nums">{text}</span>
      </span>
      <input type="range" min={min} max={max} step={0.1} value={prefs[key]} onChange={(e) => change({ [key]: Number(e.target.value) })} className="mt-2 h-8 w-full accent-forest-800" />
    </label>
  );
  const box = (key: "aloud" | "handsFree" | "check", label: string, note: ReactNode) => (
    <label className="flex cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" checked={prefs[key]} onChange={(e) => change({ [key]: e.target.checked })} className="mt-0.5 size-5 shrink-0 accent-forest-800" />
      <span>
        <span className="block text-sm font-semibold text-ink">{label}</span>
        <span className="block text-sm text-muted">{note}</span>
      </span>
    </label>
  );
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Voice settings"
      description="For you, on this device."
      footer={
        <button type="button" onClick={onClose} className={primarySmall}>
          Done
        </button>
      }
    >
      <div className="grid gap-5">
        <div>
          <label htmlFor="voice-hear" className="text-sm font-semibold text-ink">
            I will speak in
          </label>
          <select id="voice-hear" value={prefs.hearIn} onChange={(e) => change({ hearIn: e.target.value as VoicePrefs["hearIn"] })} className={`${inputClass} mt-1.5`}>
            {HEAR_IN.map((h) => (
              <option key={h.value} value={h.value}>
                {h.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-sm text-muted">The browser listens for one language at a time. With Tamil chosen, English shop words are written in Tamil letters; the assistant understands them.</p>
        </div>
        {pick("ta", "Tamil voice")}
        {pick("en", "English voice")}
        {failed && (
          <p role="alert" className="text-sm text-critical">
            That voice did not speak. Choose another one.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {slider("rate", "Speed", 0.6, 1.6, `${prefs.rate.toFixed(1)}×`)}
          {slider("volume", "Volume", 0, 1, `${Math.round(prefs.volume * 100)}%`)}
        </div>
        <div className="border-t border-line pt-3">
          {box("aloud", "Read answers aloud", "Answers are always written on the screen too.")}
          {box("handsFree", "Keep the conversation going", "Listens again after each answer, only while voice is open. It rests after two quiet turns.")}
          {box("check", "Let me check the words first", "A question is sent only when you press Ask. Otherwise it goes by itself after two seconds.")}
        </div>
        <p className="border-t border-line pt-4 text-sm text-muted">
          {hearsIt()} SoleSync never receives or keeps the sound. A voice marked online sends the answer&apos;s words to the browser&apos;s maker to be spoken. There is no wake word: that would need the microphone open all the time.
        </p>
      </div>
    </Dialog>
  );
}
