import { z } from "zod";

/**
 * One person's choices for speaking with the assistant. Kept on this device
 * and nowhere else, because voices and microphones belong to a device. They
 * hold nothing about the shop.
 */

export const HEAR_IN = [
  { value: "ta-IN", label: "Tamil, or Tamil mixed with English" },
  { value: "en-IN", label: "English (India)" },
] as const;
export type HearIn = (typeof HEAR_IN)[number]["value"];

const schema = z.object({
  hearIn: z.enum(["ta-IN", "en-IN"]).catch("ta-IN"),
  /** voiceURI for each spoken language; empty: the best one found. */
  voices: z.object({ en: z.string().max(200).catch(""), ta: z.string().max(200).catch("") }).catch({ en: "", ta: "" }),
  rate: z.number().min(0.6).max(1.6).catch(1),
  volume: z.number().min(0).max(1).catch(1),
  /** Read answers aloud. */
  aloud: z.boolean().catch(true),
  /** Listen again after each answer, until stopped. */
  handsFree: z.boolean().catch(false),
  /** Wait for a press before a question is sent. */
  check: z.boolean().catch(false),
  /** The notice on where the sound goes was accepted. */
  agreed: z.boolean().catch(false),
});
export type VoicePrefs = z.output<typeof schema>;
export const DEFAULT_PREFS: VoicePrefs = schema.parse({});
export const prefsOf = (saved: unknown): VoicePrefs => schema.catch(DEFAULT_PREFS).parse(saved ?? {});

const KEY = "solesync.voice";
export function readPrefs(): VoicePrefs {
  try {
    return prefsOf(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    return DEFAULT_PREFS;
  }
}
export function writePrefs(p: VoicePrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Private windows may refuse; the choices then last until the page closes.
  }
}
