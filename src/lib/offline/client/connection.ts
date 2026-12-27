/**
 * Whether SoleSync itself can be reached, which is not what navigator.onLine
 * says: that only knows about a cable or a Wi-Fi signal. A small request to
 * /api/health decides, and any failed request on the page asks for a new check.
 */
export type Network = "checking" | "online" | "slow" | "offline" | "reconnecting" | "server";
export type Connection = { network: Network; checkedAt: number; /** Server's clock minus this one's. */ offset: number | null; /** Times the connection was really found down, not only suspected after one failed request. */ outages: number };

const TIMEOUT = 8_000;
const SLOW = 3_000;
const WHILE_DOWN = 10_000;
const WHILE_UP = 60_000;

let state: Connection = { network: "checking", checkedAt: 0, offset: null, outages: 0 };
const listeners = new Set<() => void>();
const set = (part: Partial<Connection>) => {
  const next = { ...state, ...part };
  if (next.network === state.network && next.offset === state.offset && next.checkedAt === state.checkedAt) return;
  state = next;
  for (const l of listeners) l();
};
export const connection = () => state;
export const SERVER_STATE: Connection = state;
/** Counted once per outage, until the next good check. */
let confirmed = false;
const foundDown = (network: Network) => {
  const outages = state.outages + (confirmed ? 0 : 1);
  confirmed = true;
  set({ network, checkedAt: Date.now(), outages });
};
/** Billing goes on locally while this is true. */
export const isDown = (n: Network) => n === "offline" || n === "server" || n === "reconnecting";

let running: Promise<Connection> | null = null;
export function checkConnection(): Promise<Connection> {
  running ??= (async () => {
    if (navigator.onLine === false) foundDown("offline");
    else {
      if (state.network === "offline" || state.network === "server") set({ network: "reconnecting" });
      const from = Date.now();
      const clock = performance.now();
      try {
        const res = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
        const body = res.ok && res.headers.get("content-type")?.includes("json") ? ((await res.json()) as { ok?: boolean; now?: number }) : null;
        const took = performance.now() - clock;
        // A hotel or mobile network's own login page answers too, but not with this.
        if (body?.ok && typeof body.now === "number") {
          confirmed = false;
          set({ network: took > SLOW ? "slow" : "online", checkedAt: Date.now(), offset: Math.round(body.now - (from + took / 2)) });
        } else foundDown(res.status >= 500 ? "server" : "offline");
      } catch (error) {
        foundDown((error as Error).name === "TimeoutError" ? "server" : "offline");
      }
    }
    return state;
  })().finally(() => {
    running = null;
    plan();
  });
  return running;
}

/** A request on this page could not get through: act on it now, and check. */
export function connectionFailed() {
  if (!isDown(state.network)) set({ network: navigator.onLine === false ? "offline" : "server" });
  void checkConnection();
}

let timer: ReturnType<typeof setTimeout> | undefined;
function plan() {
  clearTimeout(timer);
  if (!listeners.size) return;
  timer = setTimeout(() => void (document.visibilityState === "visible" || isDown(state.network) ? checkConnection() : plan()), isDown(state.network) ? WHILE_DOWN : WHILE_UP);
}
const onOffline = () => foundDown("offline");
const onOnline = () => void checkConnection();
const onVisible = () => document.visibilityState === "visible" && Date.now() - state.checkedAt > 15_000 && void checkConnection();

export function watchConnection(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    void checkConnection();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearTimeout(timer);
    window.removeEventListener("offline", onOffline);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
