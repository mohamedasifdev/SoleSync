import { SYNC_BATCH, type SyncAnswer, type SyncResult } from "../shared";
import { setClock } from "./access";
import { ask, type Failure } from "./api";
import { checkConnection, connection, isDown, watchConnection } from "./connection";
import { counterDb, counterIndex, scopeKey, WAITING, type CounterDB, type Meta, type SaleStatus, type Scope } from "./db";
import { buildId, refreshStock, refreshWorkspace, warmFiles } from "./download";

/**
 * Sends waiting bills and keeps the counter's data fresh. One tab does this
 * at a time; every step can be repeated, because the server knows each bill
 * by its operation id and answers a repeat with the first result.
 */

const FRESH = 5 * 60_000;
const REVIEW_EVERY = 60_000;
const TICK = 15_000;
/** 5 s, 10 s, 20 s ... 15 minutes, a little uneven so counters do not all come at once. */
export const backoff = (fails: number) => Math.round(Math.min(15 * 60_000, 5_000 * 2 ** Math.min(fails - 1, 10)) * (0.85 + Math.random() * 0.3));

export type SyncOptions = { /** Do it now, whatever the waiting time says. */ force?: boolean; /** Only send bills; used for counters not on screen. */ sendOnly?: boolean; /** An owner handing in bills of someone else. */ onBehalf?: boolean };

async function withLock<T>(db: CounterDB, wait: boolean, work: () => Promise<T>): Promise<T | null> {
  const name = `sync:${db.name}`;
  if (navigator.locks) return navigator.locks.request(name, wait ? {} : { ifAvailable: true }, (lock) => (lock ? work() : null)) as Promise<T | null>;
  const token = crypto.randomUUID();
  const got = await db.transaction("rw", db.meta, async () => {
    const l = await db.read("lease");
    if (l && l.until > Date.now()) return false;
    await db.write("lease", { token, until: Date.now() + 120_000 });
    return true;
  });
  if (!got) return null;
  try {
    return await work();
  } finally {
    if ((await db.read("lease"))?.token === token) await db.meta.delete("lease");
  }
}

const NONE: Meta["sync"] = { lastOkAt: 0, lastTryAt: 0, fails: 0, nextAt: 0, error: null, runningUntil: 0 };

/** Applies one answer. Pairs leave the counter's set-aside stock only when the server has taken them out of its own. */
export async function applyResult(db: CounterDB, r: SyncResult) {
  await db.transaction("rw", [db.sales, db.stock, db.events], async () => {
    const s = await db.sales.get(r.operationId);
    if (!s || s.status === "synced" || s.status === "closed") return;
    if (r.status === "synced") {
      for (const l of s.payload.lines) {
        const row = await db.stock.get(l.item.variantId);
        if (row) await db.stock.put({ ...row, quantity: Math.max(0, row.quantity - l.quantity), held: Math.max(0, row.held - l.quantity) });
      }
      await db.sales.update(s.operationId, { status: "synced", saleId: r.saleId, saleNumber: r.number, syncedAt: r.at || Date.now(), error: null });
      await db.note("synced", `${s.reference} is ${r.number}`);
    } else if (r.status === "retry") {
      const attempts = s.attempts + 1;
      await db.sales.update(s.operationId, { status: "retry", attempts, nextTryAt: Date.now() + backoff(attempts), error: { code: "server", message: r.message } });
    } else if (r.status === "unknown") {
      // Sent once, and the server does not have it: send it again.
      if (s.status === "review") await db.sales.update(s.operationId, { status: "pending", nextTryAt: 0 });
    } else {
      // A bill refused for its contents is not stored on the server, so it counts as "only here".
      const status: SaleStatus = r.status === "review" ? (r.reason === "contents_differ" ? "rejected" : "review") : r.status;
      const error = { code: r.status === "review" ? r.reason : r.status, message: r.message };
      if (s.status === status && s.error?.message === error.message) return;
      await db.sales.update(s.operationId, { status, error });
      await db.note(status, `${s.reference}: ${r.message}`);
    }
  });
}

type SendOutcome = { ok: true; decided: boolean } | Failure;
async function send(db: CounterDB, o: SyncOptions): Promise<SendOutcome> {
  let decided = false;
  const seen = new Set<string>();
  const user = o.onBehalf ? undefined : db.scope.userId;
  for (;;) {
    const now = Date.now();
    // "sending" here means an earlier attempt was cut off: this tab holds the lock, so nobody else is sending.
    const waiting = (await db.sales.where("status").anyOf(WAITING).sortBy("sequence")).filter((s) => !seen.has(s.operationId) && (o.force || s.nextTryAt <= now));
    const batch = waiting.slice(0, SYNC_BATCH);
    const review = seen.size ? [] : ((await db.sales.where("status").anyOf(["review", "rejected"]).primaryKeys()) as string[]).slice(0, 200);
    if (!batch.length && !review.length) return { ok: true, decided };
    batch.forEach((s) => seen.add(s.operationId));
    const ids = batch.map((s) => s.operationId);
    await db.sales.bulkUpdate(ids.map((key) => ({ key, changes: { status: "sending" as const, lastTryAt: now } })));
    const from = Date.now();
    const r = await ask<SyncAnswer>(db.scope.slug, "sync", { user, sales: batch.map((s) => s.payload), ask: review }, 90_000);
    if (!r.ok) {
      const auth = ["unauthorized", "other_user", "not_found"].includes(r.code);
      await db.transaction("rw", db.sales, async () => {
        for (const s of batch) {
          const attempts = s.attempts + 1;
          await db.sales.update(s.operationId, { status: auth ? "auth" : "retry", attempts, nextTryAt: Date.now() + backoff(attempts), error: { code: r.code, message: r.message } });
        }
      });
      return r;
    }
    await setClock(db, r.data.now, from);
    for (const x of r.data.results) {
      if (review.includes(x.operationId) && (x.status === "synced" || x.status === "closed")) decided = true;
      await applyResult(db, x);
    }
    // A bill the answer left out is not known to be saved.
    for (const id of ids) if (!r.data.results.some((x) => x.operationId === id)) await applyResult(db, { operationId: id, status: "retry", message: "The server gave no answer for this bill." });
    if (waiting.length <= batch.length) return { ok: true, decided };
  }
}

export async function syncNow(db: CounterDB, o: SyncOptions = {}): Promise<{ ok: boolean; message: string }> {
  const done = await withLock(db, Boolean(o.force), async () => {
    const state = { ...NONE, ...(await db.read("sync")) };
    if (!o.force && state.nextAt > Date.now()) return { ok: false, message: "Waiting before the next try." };
    if (!(await db.read("counter"))) return { ok: false, message: "This counter is not prepared." };
    const save = (part: Partial<Meta["sync"]>) => db.write("sync", Object.assign(state, part));
    await save({ lastTryAt: Date.now(), runningUntil: Date.now() + 120_000 });
    const failed = async (f: Failure) => {
      const fails = state.fails + 1;
      await save({ fails, nextAt: Date.now() + backoff(fails), error: { code: f.code, message: f.message }, runningUntil: 0 });
      return { ok: false, message: f.message };
    };
    try {
      const sent = await send(db, o);
      if (!sent.ok) return await failed(sent);
      if (!o.sendOnly && !o.onBehalf && (await db.read("readyAt"))) {
        const [stock, catalogue] = [await db.read("stock"), await db.read("catalogue")];
        const old = (at?: number) => !at || Date.now() - at > FRESH || at > Date.now();
        if (o.force || (await db.read("progress")) || (await db.read("block")) || old(catalogue && catalogue.at - (connection().offset ?? 0))) {
          const w = await refreshWorkspace(db);
          if (!w.ok) return await failed(w);
        }
        if (o.force || sent.decided || stock?.full || old(stock?.at) || (await db.online.filter((t) => Boolean(t.doneAt)).count())) {
          const s = await refreshStock(db, { full: sent.decided });
          if (!s.ok) return await failed(s);
        }
        const assets = await db.read("assets");
        if (assets?.build !== buildId || !assets.camera) await warmFiles(db).catch(() => undefined);
      }
      await tidy(db);
      await save({ lastOkAt: Date.now(), fails: 0, nextAt: 0, error: null, runningUntil: 0 });
      return { ok: true, message: "Everything is up to date." };
    } catch (error) {
      console.error("[offline] sync", error);
      return await failed({ ok: false, code: "local", message: "Synchronizing stopped because of a problem on this device. It will be tried again." });
    }
  });
  return done ?? { ok: true, message: "Another window of SoleSync is already synchronizing." };
}

/** Old finished bills and events go; anything a person or the server still has to deal with stays. */
async function tidy(db: CounterDB) {
  const days = (await db.read("prefs"))?.keepDays ?? 30;
  const before = Date.now() - days * 86_400_000;
  await db.sales.where("status").anyOf(["synced", "closed"]).and((s) => s.soldAt < before).delete();
  await db.events.where("at").below(Date.now() - 90 * 86_400_000).delete();
}

/** Sends what other counters of this person still hold here, such as after switching shop or branch. */
async function sendOthers(current: Scope) {
  for (const c of await counterIndex().counters.where("userId").equals(current.userId).toArray()) {
    if (c.key === scopeKey(current)) continue;
    const db = counterDb(c);
    if (await db.sales.where("status").anyOf([...WAITING, "review"]).count()) await syncNow(db, { sendOnly: true });
  }
}

// --- When ------------------------------------------------------------------------------------------------

/**
 * Synchronizes while the page is open: at the start, when the connection comes
 * back, when the window is shown again, after a sale, and every few seconds
 * when something is due. Returns how to stop.
 */
export function keepSynced(scope: Scope) {
  const db = counterDb(scope);
  let stopped = false;
  // Opened during an outage: its end counts.
  let known = connection().outages - (isDown(connection().network) ? 1 : 0);
  const due = async () => {
    if (stopped || isDown(connection().network) || navigator.onLine === false) return;
    if (!(await db.read("counter"))) return;
    const now = Date.now();
    const s = { ...NONE, ...(await db.read("sync")) };
    if (s.nextAt > now) return;
    const waiting = await db.sales.where("status").anyOf(WAITING).filter((x) => x.nextTryAt <= now).count();
    const review = await db.sales.where("status").anyOf(["review", "rejected"]).count();
    if (waiting || now - s.lastOkAt > FRESH || (review && now - s.lastOkAt > REVIEW_EVERY)) await syncNow(db);
  };
  const go = () => void due().catch((e) => console.error("[offline] sync", e));
  const back = async () => {
    // The connection is new: earlier waiting times say nothing about it.
    await db.transaction("rw", [db.meta, db.sales], async () => {
      const s = await db.read("sync");
      if (s) await db.write("sync", { ...s, nextAt: 0 });
      await db.sales.where("status").anyOf(WAITING).modify({ nextTryAt: 0 });
    });
    await due();
    if (!stopped) await sendOthers(scope);
  };
  const unwatch = watchConnection(() => {
    // One failed request is not an outage: its waiting time stands, or a busy server would be asked without a pause.
    const c = connection();
    if (isDown(c.network) || c.network === "checking" || c.outages === known) return;
    known = c.outages;
    void back().catch((e) => console.error("[offline] sync", e));
  });
  const onVisible = () => document.visibilityState === "visible" && go();
  const onWorker = (e: MessageEvent) => {
    if (e.data?.type === "SYNC") void checkConnection().then(go);
  };
  document.addEventListener("visibilitychange", onVisible);
  navigator.serviceWorker?.addEventListener("message", onWorker);
  const timer = setInterval(go, TICK);
  void checkConnection()
    .then(async (c) => {
      if (!stopped && !isDown(c.network)) await back();
    })
    .catch((e) => console.error("[offline] sync", e));
  return () => {
    stopped = true;
    unwatch();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.removeEventListener("message", onWorker);
  };
}
