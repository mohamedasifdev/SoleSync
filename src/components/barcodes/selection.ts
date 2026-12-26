"use client";

import { useSyncExternalStore } from "react";
import { LABEL_LIMITS } from "@/lib/labels/design";

/** The items chosen for printing, kept for this tab while moving between list pages. */
const key = (slug: string) => `ss_labels_${slug}`;
const listeners = new Set<() => void>();
const EMPTY: string[] = [];
let cache: { raw: string | null; ids: string[] } = { raw: null, ids: EMPTY };

export function readSelection(slug: string): string[] {
  try {
    const raw = sessionStorage.getItem(key(slug));
    if (raw !== cache.raw) {
      const list = JSON.parse(raw ?? "[]") as unknown;
      cache = { raw, ids: Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : EMPTY };
    }
    return cache.ids;
  } catch {
    return EMPTY;
  }
}
export function writeSelection(slug: string, ids: string[]) {
  try {
    sessionStorage.setItem(key(slug), JSON.stringify([...new Set(ids)].slice(0, LABEL_LIMITS.items)));
  } catch {}
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const useSelection = (slug: string) =>
  useSyncExternalStore(
    subscribe,
    () => readSelection(slug),
    () => EMPTY,
  );
