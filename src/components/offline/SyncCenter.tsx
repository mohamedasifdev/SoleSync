"use client";

import { CloudDownload, HardDrive, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { Dialog } from "@/components/inventory/kit";
import { Notice, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { ask } from "@/lib/offline/client/api";
import { checkConnection, isDown } from "@/lib/offline/client/connection";
import { counterDb, counterIndex, deleteCounter, scopeKey, UNSENT, type CounterEntry, type Scope } from "@/lib/offline/client/db";
import { refreshStock, refreshWorkspace, warmFiles } from "@/lib/offline/client/download";
import { syncNow } from "@/lib/offline/client/sync";
import { ago, clock, useConnection, useCounterView, useLive, useNow } from "./hooks";
import { LocalBills, overall, SyncButton, ToneBadge, TONES } from "./parts";
import { PrepareDialog } from "./Prepare";

type Result = { ok: boolean; message: string } | null;
const size = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** Everything about this device as an offline counter. */
export function SyncCenter({ slug, shopId, userId, branch, enabled, allowed, owner }: { slug: string; shopId: string; userId: string; branch: { id: string; name: string }; enabled: boolean; allowed: boolean; owner: boolean }) {
  const scope = useMemo<Scope>(() => ({ slug, shopId, userId, branchId: branch.id }), [slug, shopId, userId, branch.id]);
  const db = counterDb(scope);
  const { network } = useConnection();
  const view = useCounterView(scope);
  const now = useNow();
  const [show, setShow] = useState<"open" | "all">("open");
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<Result>(null);

  const run = async (name: string, work: () => Promise<{ ok: boolean; message?: string }>, done: string) => {
    setBusy(name);
    setResult(null);
    try {
      if (isDown((await checkConnection()).network)) setResult({ ok: false, message: "You are offline. This needs the internet." });
      else {
        const r = await work();
        setResult({ ok: r.ok, message: r.ok ? done : (r.message ?? "That did not work. Try again.") });
      }
    } catch (error) {
      console.error("[offline]", error);
      setResult({ ok: false, message: "That did not work on this device. Try again." });
    }
    setBusy("");
  };

  if (!view) return <div className="card mt-5 h-64 animate-pulse" aria-busy="true" aria-label="Loading" />;
  const prepared = Boolean(view.counter) && view.state !== "none" && view.state !== "pending";
  const o = overall(network, view, now);
  return (
    <div className="mt-5 grid gap-5">
      <section aria-label="Status" className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-2xl ring-1", TONES[o.tone])}>
              <o.icon className={cn("size-5", o.tone === "busy" && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-ink">{o.label}</h2>
              <p className="text-sm text-muted">{!prepared && !isDown(network) ? "This device is not prepared for offline billing yet." : o.detail}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {prepared && <SyncButton primary busy={busy === "sync"} disabled={Boolean(busy)} onClick={() => run("sync", () => syncNow(db, { force: true }), "Everything is up to date.")} />}
            {allowed && enabled && !prepared && (
              <button type="button" onClick={() => setPreparing(true)} className={primarySmall}>
                <CloudDownload className="size-4" aria-hidden="true" />
                {view.state === "pending" ? "Waiting for approval" : "Prepare this device"}
              </button>
            )}
          </div>
        </div>
        {!enabled && <p className="mt-4 rounded-xl bg-warning-soft px-3 py-2 text-sm text-ink">{owner ? "Offline billing is off for the shop. Turn it on under Counters and settings." : "Offline billing is off for the shop. The owner can turn it on."}</p>}
        {enabled && !allowed && <p className="mt-4 rounded-xl bg-warning-soft px-3 py-2 text-sm text-ink">You do not have permission to bill offline. The owner can allow it on the Team page.</p>}
        {result && <Notice result={result} className="mt-4" />}
        {prepared && (
          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-5 sm:grid-cols-3 lg:grid-cols-4">
            <Fact label="Waiting on this device" value={view.waiting} note={view.waiting ? formatPaise(view.waitingPaise) : "Nothing to send"} tone={view.waiting ? "text-warning" : undefined} />
            <Fact label="Need attention" value={view.attention} note={view.attention ? formatPaise(view.attentionPaise) : "None"} tone={view.attention ? "text-critical" : undefined} />
            <Fact label="Synchronized" value={view.synced} note={`Kept here for ${view.keepDays} days`} />
            <Fact label="Last synchronized" value={ago(view.lastSyncAt, now)} />
            <Fact label="Offline billing until" value={clock(view.expiresAt)} note={view.state === "expired" ? "Expired" : "Renewed each time you are online"} tone={view.state === "expired" ? "text-critical" : undefined} />
            <Fact label="Prices and stock from" value={ago(view.dataAt, now)} note={view.settings ? `May be up to ${view.settings.maxCacheHours} h old` : undefined} />
            <Fact label="Set aside for this device" value={`${view.heldPairs.toLocaleString("en-IN")} pairs`} note={`${view.products.toLocaleString("en-IN")} ${view.products === 1 ? "product" : "products"}`} />
            <Fact label="This counter" value={view.counter!.name} note={`No. ${view.counter!.number}, ${branch.name}`} />
          </dl>
        )}
      </section>

      {(prepared || view.unsent > 0 || view.synced > 0) && (
        <section aria-labelledby="bills-title" className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
            <h2 id="bills-title" className="font-bold text-ink">
              Bills made offline on this device
            </h2>
            <div className="flex items-center gap-2">
              <div role="group" aria-label="Which bills" className="flex rounded-full bg-mint-50 p-1">
                {(["open", "all"] as const).map((k) => (
                  <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={cn("h-8 rounded-full px-3 text-sm font-semibold", show === k ? "bg-forest-900 text-white" : "text-ink-soft")}>
                    {k === "open" ? "Not finished" : "All"}
                  </button>
                ))}
              </div>
              {view.failed > 0 && <SyncButton busy={busy === "sync"} disabled={Boolean(busy)} onClick={() => run("sync", () => syncNow(db, { force: true }), "Everything is up to date.")}>Retry failed</SyncButton>}
            </div>
          </div>
          <LocalBills db={db} show={show} now={now} empty={show === "open" ? "Every bill made on this device is synchronized." : "No bill has been made offline on this device."} />
        </section>
      )}

      <OthersHere scope={scope} owner={owner} />
      {prepared && <Storage scope={scope} busy={busy} run={run} unsent={view.unsent} now={now} />}
      <PrepareDialog scope={scope} branchName={branch.name} open={preparing} onClose={() => setPreparing(false)} />
    </div>
  );
}

function Fact({ label, value, note, tone }: { label: string; value: ReactNode; note?: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={cn("mt-0.5 font-bold wrap-break-word text-ink tabular-nums", tone)}>{value}</dd>
      {note && <dd className="text-xs text-muted">{note}</dd>}
    </div>
  );
}

function Storage({ scope, busy, run, unsent, now }: { scope: Scope; busy: string; run: (name: string, work: () => Promise<{ ok: boolean; message?: string }>, done: string) => Promise<void>; unsent: number; now: number }) {
  const router = useRouter();
  const db = counterDb(scope);
  const info = useLive(async () => ({ assets: await db.read("assets"), estimate: await navigator.storage?.estimate?.().catch(() => undefined), kept: await navigator.storage?.persisted?.().catch(() => false), keep: (await db.read("prefs"))?.keepDays ?? 30, events: await db.events.orderBy("at").reverse().limit(30).toArray() }), db.name);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState("");
  if (!info) return null;
  const used = info.estimate?.usage ?? 0;
  const quota = info.estimate?.quota ?? 0;
  const tight = quota > 0 && quota - used < 200e6;
  const remove = async () => {
    setProblem("");
    try {
      await deleteCounterAndClose(scope);
      setRemoving(false);
      router.refresh();
    } catch (e) {
      setProblem((e as Error).message === "unsent" ? "Some bills are only on this device. Synchronize them first." : (e as Error).message);
    }
  };
  return (
    <section aria-labelledby="storage-title" className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="storage-title" className="flex items-center gap-2 font-bold text-ink">
          <HardDrive className="size-4 text-forest-700" aria-hidden="true" />
          Data on this device
        </h2>
        <div className="flex flex-wrap gap-2">
          <SyncButton
            busy={busy === "data"}
            disabled={Boolean(busy)}
            onClick={() =>
              run(
                "data",
                async () => {
                  const w = await refreshWorkspace(db, { full: true });
                  if (!w.ok) return w;
                  const s = await refreshStock(db, { full: true });
                  if (s.ok) await warmFiles(db);
                  return s;
                },
                "Products, prices and stock are downloaded again.",
              )
            }
          >
            Refresh data
          </SyncButton>
          <button type="button" disabled={Boolean(busy)} onClick={() => setRemoving(true)} className={cn(secondarySmall, "text-critical")}>
            <Trash2 className="size-4" aria-hidden="true" />
            Remove from this device
          </button>
        </div>
      </div>
      <ul className="mt-4 grid gap-2 text-sm text-ink-soft">
        <li className="flex flex-wrap items-center gap-2">
          <ToneBadge tone={tight ? "bad" : "good"}>{tight ? "Space is short" : "Space"}</ToneBadge>
          {used ? `${size(used)} used of about ${size(quota)} this browser allows.` : "This browser does not say how much space is used."}
        </li>
        <li className="flex flex-wrap items-center gap-2">
          <ToneBadge tone={info.kept ? "good" : "wait"}>{info.kept ? "Protected" : "Not protected"}</ToneBadge>
          {info.kept ? "The browser will not clear this data by itself." : "The browser may clear this data if the device runs out of space. Install SoleSync as an app to protect it."}
        </li>
        <li className="flex flex-wrap items-center gap-2">
          <ToneBadge tone={info.assets?.camera ? "good" : "wait"}>{info.assets?.camera ? "Camera ready" : "Camera not saved"}</ToneBadge>
          {info.assets?.camera ? "Camera scanning works offline." : "Camera scanning may need the internet. Refresh data to save it."} {info.assets ? `${info.assets.pictures} product pictures saved.` : ""}
        </li>
      </ul>
      <label className="mt-4 flex flex-wrap items-center gap-2 text-sm text-ink">
        Keep synchronized bills on this device for
        <select value={info.keep} onChange={(e) => void db.write("prefs", { keepDays: Number(e.target.value) })} className="h-9 rounded-xl bg-white px-2 font-semibold ring-1 ring-line">
          {[7, 30, 90].map((d) => (
            <option key={d} value={d}>
              {d} days
            </option>
          ))}
        </select>
      </label>
      <details className="mt-4 text-sm">
        <summary className="min-h-8 cursor-pointer font-semibold text-forest-800">What happened on this device</summary>
        <ul className="mt-2 divide-y divide-line">
          {info.events.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-3 py-1.5">
              <span className="text-muted tabular-nums">{ago(e.at, now)}</span>
              <span className="font-semibold text-ink">{EVENTS[e.what] ?? e.what}</span>
              <span className="text-ink-soft">{e.note}</span>
            </li>
          ))}
        </ul>
      </details>
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title="Remove offline data from this device?"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setRemoving(false)} className={secondarySmall}>
              Keep it
            </button>
            <button type="button" disabled={unsent > 0} onClick={remove} className={cn(primarySmall, "bg-critical hover:bg-critical/90")}>
              Remove
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">
          {unsent > 0 ? `${unsent} ${unsent === 1 ? "bill is" : "bills are"} only on this device, so nothing can be removed yet. Synchronize first.` : "Products, stock and the list of offline bills are deleted here. The bills themselves are safe on the server, and the set-aside pairs go back to general stock."}
        </p>
        {problem && <Notice result={{ ok: false, message: problem }} className="mt-3" />}
      </Dialog>
    </section>
  );
}
const EVENTS: Record<string, string> = { prepared: "Prepared", sold: "Sold", synced: "Synchronized", review: "Needs review", rejected: "Not accepted", closed: "Closed by the owner", held: "Held" };

/** The pairs go back to the shop first; if the server cannot be told, they return by themselves later. */
export async function deleteCounterAndClose(scope: Scope) {
  const db = counterDb(scope);
  if (await db.sales.where("status").anyOf(UNSENT).count()) throw new Error("unsent");
  const counter = await db.read("counter");
  await deleteCounter(scope);
  if (counter) await ask(scope.slug, "close", { deviceId: counter.id }, 10_000);
}

/** Bills of someone else that never left this browser, such as after a shift ended while offline. */
function OthersHere({ scope, owner }: { scope: Scope; owner: boolean }) {
  const list = useLive(async () => {
    const others = (await counterIndex().counters.toArray()).filter((c) => c.shopId === scope.shopId && c.key !== scopeKey(scope));
    return others;
  }, scopeKey(scope));
  if (!list?.length) return null;
  return (
    <>
      {list.map((c) => (
        <Other key={c.key} entry={c} mine={c.userId === scope.userId} owner={owner} />
      ))}
    </>
  );
}
function Other({ entry, mine, owner }: { entry: CounterEntry; mine: boolean; owner: boolean }) {
  const db = counterDb(entry);
  const waiting = useLive(async () => ({ n: await db.sales.where("status").anyOf(UNSENT).count() }), entry.key);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  if (!waiting?.n && !result) return null;
  return (
    <section className="card flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-bold text-ink">
          {waiting?.n ?? 0} {waiting?.n === 1 ? "bill" : "bills"} of {mine ? `yours at ${entry.branchName}` : entry.userName}
        </p>
        <p className="text-muted">{mine ? "Made at another branch on this device. They are sent as soon as you are online." : owner ? `Still only on this device. They are sent when ${entry.userName} logs in here, or you can hand them in now and decide each one.` : `Still only on this device. They are sent when ${entry.userName} logs in here.`}</p>
        {result && <Notice result={result} className="mt-2" />}
      </div>
      {(mine || owner) && Boolean(waiting?.n) && (
        <SyncButton
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const r = await syncNow(db, mine ? { force: true, sendOnly: true } : { force: true, onBehalf: true });
            setResult(r.ok ? { ok: true, message: mine ? "Sent." : "Handed in. They are waiting under Bills to review." } : r);
            setBusy(false);
          }}
        >
          {mine ? "Send now" : "Hand in for review"}
        </SyncButton>
      )}
    </section>
  );
}
