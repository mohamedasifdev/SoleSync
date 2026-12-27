import { REVIEW_REASONS, type OfflineSettings, type ReviewReason } from "../shared";
import { counterIndex, scopeKey, UNSENT, WAITING, writeHint, type CounterDB, type LocalSale, type Meta, type SaleStatus } from "./db";

/** What the screens show about one counter, worked out from its database in one go. */
export type CounterView = {
  /** none: not prepared. pending: waits for the owner. ready: may sell offline. expired and blocked say why not. */
  state: "none" | "pending" | "ready" | "blocked" | "expired";
  reason: string;
  counter: Meta["counter"] | null;
  settings: OfflineSettings | null;
  waiting: number;
  waitingPaise: number;
  unsent: number;
  attention: number;
  attentionPaise: number;
  failed: number;
  synced: number;
  lastSyncAt: number;
  syncing: boolean;
  error: Meta["sync"]["error"];
  nextTryAt: number;
  dataAt: number;
  stockAt: number;
  expiresAt: number;
  heldPairs: number;
  products: number;
  assets: Meta["assets"] | null;
  hasPin: boolean;
  keepDays: number;
};

export async function counterView(db: CounterDB): Promise<CounterView> {
  const [counter, rules, ready, block, sync, catalogue, stock, assets, pin, prefs, entry] = await Promise.all([db.read("counter"), db.read("rules"), db.read("readyAt"), db.read("block"), db.read("sync"), db.read("catalogue"), db.read("stock"), db.read("assets"), db.read("pin"), db.read("prefs"), counterIndex().counters.get(scopeKey(db.scope))]);
  const count: Partial<Record<SaleStatus, number>> = {};
  let waitingPaise = 0;
  let attentionPaise = 0;
  await db.sales.each((s) => {
    count[s.status] = (count[s.status] ?? 0) + 1;
    if (WAITING.includes(s.status)) waitingPaise += s.payload.totalPaise;
    if (s.status === "review" || s.status === "rejected") attentionPaise += s.payload.totalPaise;
  });
  let heldPairs = 0;
  await db.stock.each((r) => void (heldPairs += r.held));
  const sum = (list: SaleStatus[]) => list.reduce((n, k) => n + (count[k] ?? 0), 0);
  const now = Date.now();
  const expired = rules && now > rules.grant.exp;
  const blocked = entry?.loggedOut ? "Log in again to bill offline on this device." : (block?.message ?? "");
  const state: CounterView["state"] = !counter ? "none" : counter.status === "pending" && !ready ? "pending" : blocked ? "blocked" : !ready ? "none" : expired ? "expired" : "ready";
  const waiting = sum(WAITING);
  writeHint(scopeKey(db.scope), counter || waiting ? { ready: state === "ready", pending: sum(UNSENT) } : null);
  return {
    state, reason: blocked || (expired ? "Offline authorization expired. Connect to the internet to continue." : ""), counter: counter ?? null, settings: rules?.workspace.settings ?? null,
    waiting, waitingPaise, unsent: sum(UNSENT), attention: sum(["review", "rejected"]), attentionPaise, failed: sum(["retry", "auth"]), synced: count.synced ?? 0,
    lastSyncAt: sync?.lastOkAt ?? 0, syncing: (sync?.runningUntil ?? 0) > now, error: sync?.error ?? null, nextTryAt: sync?.nextAt ?? 0, dataAt: catalogue?.at ?? 0, stockAt: stock?.at ?? 0, expiresAt: rules?.grant.exp ?? 0,
    heldPairs, products: await db.products.count(), assets: assets ?? null, hasPin: Boolean(pin), keepDays: prefs?.keepDays ?? 30,
  };
}

const CONFLICTS: ReviewReason[] = ["insufficient_stock", "product_archived", "price_mismatch", "already_billed", "contents_differ", "reference_used"];
export type Tone = "good" | "busy" | "wait" | "bad";
/** A bill's state as a word and a tone. */
export function statusText(s: Pick<LocalSale, "status" | "error">): { label: string; tone: Tone } {
  switch (s.status) {
    case "pending": return { label: "Waiting to synchronize", tone: "wait" };
    case "sending": return { label: "Synchronizing", tone: "busy" };
    case "retry": return { label: "Will be tried again", tone: "wait" };
    case "auth": return { label: "Log in to synchronize", tone: "bad" };
    case "synced": return { label: "Synchronized", tone: "good" };
    case "closed": return { label: "Closed by the owner", tone: "bad" };
    case "rejected": return { label: "Not accepted", tone: "bad" };
    default: return { label: CONFLICTS.includes(s.error?.code as ReviewReason) ? "Conflict" : "Needs review", tone: "bad" };
  }
}
export const problemText = (s: Pick<LocalSale, "error" | "status">) => (s.status === "synced" || !s.error ? "" : (REVIEW_REASONS[s.error.code as ReviewReason] ? `${REVIEW_REASONS[s.error.code as ReviewReason].label}. ` : "") + s.error.message);
