"use client";

import { useSyncExternalStore } from "react";

/** How scanning behaves on this device. Kept in the browser: a scanner belongs to a counter, not to an account. */
export type ScannerSettings = {
  /** The key a USB or Bluetooth scanner sends after the code. */
  end: "enter-tab" | "none";
  /** Characters the scanner is set to add around each code; taken off before the lookup. */
  prefix: string;
  suffix: string;
  /** Slow wireless scanners leave longer gaps between characters. */
  slow: boolean;
  sound: boolean;
  vibrate: boolean;
};
export const DEFAULT_SETTINGS: ScannerSettings = { end: "enter-tab", prefix: "", suffix: "", slow: false, sound: true, vibrate: true };
const KEY = "ss_scanner";

let cached: ScannerSettings | null = null;
const listeners = new Set<() => void>();

export function readSettings(): ScannerSettings {
  if (cached) return cached;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<ScannerSettings>;
    cached = {
      end: raw.end === "none" ? "none" : "enter-tab",
      prefix: String(raw.prefix ?? "").slice(0, 10),
      suffix: String(raw.suffix ?? "").slice(0, 10),
      slow: raw.slow === true,
      sound: raw.sound !== false,
      vibrate: raw.vibrate !== false,
    };
  } catch {
    cached = DEFAULT_SETTINGS;
  }
  return cached;
}
export function writeSettings(next: ScannerSettings) {
  cached = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private windows may refuse storage; the setting then lasts until the page closes.
  }
  listeners.forEach((l) => l());
}
export const useScannerSettings = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    readSettings,
    () => DEFAULT_SETTINGS,
  );

let audio: AudioContext | null = null;
/** A short tone: high for found, low and double for a problem. Never the only feedback; the result is always written on screen. */
export function signal(good: boolean) {
  const s = readSettings();
  if (s.vibrate) navigator.vibrate?.(good ? 40 : [80, 60, 80]);
  if (!s.sound) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const beep = (at: number, hz: number, ms: number) => {
      const o = audio!.createOscillator();
      const g = audio!.createGain();
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.08, audio!.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.0001, audio!.currentTime + at + ms / 1000);
      o.connect(g).connect(audio!.destination);
      o.start(audio!.currentTime + at);
      o.stop(audio!.currentTime + at + ms / 1000);
    };
    if (good) beep(0, 1320, 90);
    else {
      beep(0, 220, 140);
      beep(0.18, 220, 160);
    }
  } catch {
    // No sound on this device; the message on screen is enough.
  }
}
