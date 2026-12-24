"use client";

import { useSyncExternalStore } from "react";

/**
 * Install state for the in-app "Install SoleSync" option.
 *
 * Chrome and Edge fire `beforeinstallprompt` when the app can be installed
 * and is not installed yet; an inline script in the root layout captures it
 * before React loads (it can fire early) and keeps it on `window`. Safari on
 * iPhone and iPad has no prompt: there the option shows the Share → Add to
 * Home Screen steps instead.
 */

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

declare global {
  interface Window {
    __ssInstallEvent?: InstallPromptEvent | null;
  }
  interface Navigator {
    standalone?: boolean;
  }
}

export type InstallState = {
  /** Running as the installed app (standalone window or home-screen app). */
  standalone: boolean;
  /** The browser offers a native install prompt right now. */
  canPrompt: boolean;
  /** iPhone / iPad, where installing means Add to Home Screen. */
  ios: boolean;
};

const SERVER: InstallState = { standalone: false, canPrompt: false, ios: false };
let snapshot: InstallState = SERVER;

function read(): InstallState {
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const canPrompt = !standalone && Boolean(window.__ssInstallEvent);
  if (snapshot.standalone !== standalone || snapshot.canPrompt !== canPrompt || snapshot.ios !== ios) snapshot = { standalone, canPrompt, ios };
  return snapshot;
}

function subscribe(onChange: () => void) {
  const media = window.matchMedia("(display-mode: standalone)");
  const installed = () => {
    window.__ssInstallEvent = null;
    onChange();
  };
  window.addEventListener("ss-installable", onChange);
  window.addEventListener("appinstalled", installed);
  media.addEventListener("change", onChange);
  return () => {
    window.removeEventListener("ss-installable", onChange);
    window.removeEventListener("appinstalled", installed);
    media.removeEventListener("change", onChange);
  };
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, read, () => SERVER);
}

/** Opens the browser's install dialog. Resolves to true when the person installs. */
export async function promptInstall(): Promise<boolean> {
  const event = window.__ssInstallEvent;
  if (!event) return false;
  window.__ssInstallEvent = null; // A prompt can be shown once.
  await event.prompt();
  const { outcome } = await event.userChoice;
  window.dispatchEvent(new Event("ss-installable"));
  return outcome === "accepted";
}

const DISMISS_KEY = "ss-install-dismissed";
const DISMISS_DAYS = 30;

export function installDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    return Date.now() - at < DISMISS_DAYS * 864e5;
  } catch {
    return false;
  }
}

export function dismissInstall() {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {}
}
