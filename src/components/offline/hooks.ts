"use client";

import { liveQuery } from "dexie";
import { useEffect, useState, useSyncExternalStore } from "react";
import { connection, SERVER_STATE, watchConnection } from "@/lib/offline/client/connection";
import { counterDb, scopeKey, type Scope } from "@/lib/offline/client/db";
import { counterView, type CounterView } from "@/lib/offline/client/view";

export const useConnection = () => useSyncExternalStore(watchConnection, connection, () => SERVER_STATE);

/** A local query that is asked again whenever its tables change, in this tab or another. undefined until the first answer. */
export function useLive<T>(query: () => Promise<T>, key: string): T | undefined {
  const [value, setValue] = useState<{ key: string; data: T }>();
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: (data) => setValue({ key, data }), error: (e) => console.error("[offline]", e) });
    return () => sub.unsubscribe();
    // The key stands for everything the query uses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return value?.key === key ? value.data : undefined;
}

export function useCounterView(scope: Scope | null): CounterView | undefined {
  return useLive(async () => (scope ? counterView(counterDb(scope)) : undefined), scope ? scopeKey(scope) : "") ?? undefined;
}

/** The time now, renewed every half minute, for "5 minutes ago". 0 until the page is in the browser. */
export function useNow() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  return now;
}

export function ago(at: number, now: number) {
  if (!at) return "Never";
  if (!now) return "";
  const m = Math.floor((now - at) / 60_000);
  return m < 1 ? "Just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : clock(at);
}
export const clock = (at: number) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const timeOnly = (at: number) => new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
