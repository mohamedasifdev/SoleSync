"use client";

import { ArrowRight, ChevronRight, Lock, LockKeyhole } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { wantedPage } from "@/components/pwa/OfflineRetry";
import { Counter } from "@/components/sales/Counter";
import { Container } from "@/components/ui/Container";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { LogoMark } from "@/components/ui/Logo";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { tryPin } from "@/lib/offline/client/access";
import { isDown } from "@/lib/offline/client/connection";
import { counterDb, counterIndex, UNSENT, type CounterDB, type CounterEntry } from "@/lib/offline/client/db";
import { keepSynced, syncNow } from "@/lib/offline/client/sync";
import { ago, clock, useConnection, useCounterView, useLive, useNow } from "./hooks";
import { LocalBills, overall, SyncButton, TONES } from "./parts";
import { ReceiptDialog, type Shown } from "./ReceiptView";

/** Locks by itself after this long without a key, tap or scan. */
const IDLE = 10 * 60_000;

/** SoleSync without a connection: choose the counter, enter its PIN, bill. `children` is the plain message for everyone else. */
export function OfflineApp({ children }: { children: ReactNode }) {
  const list = useLive(async () => {
    const all = await counterIndex().counters.toArray();
    return Promise.all(all.map(async (c) => ({ ...c, unsent: await counterDb(c).sales.where("status").anyOf(UNSENT).count() })));
  }, "counters");
  const [open, setOpen] = useState<CounterEntry | null>(null);
  const usable = list?.filter((c) => c.ready || c.unsent > 0) ?? [];
  if (open) return <Workspace key={open.key} entry={open} onLock={() => setOpen(null)} />;
  if (!usable.length) return children;
  return <Door list={usable} onOpen={setOpen} />;
}

type Listed = CounterEntry & { unsent: number };
function Door({ list, onOpen }: { list: Listed[]; onOpen: (c: CounterEntry) => void }) {
  const { network } = useConnection();
  const online = network === "online" || network === "slow";
  const [chosen, setChosen] = useState<string | null>(null);
  const ready = list.filter((c) => c.ready && !c.loggedOut);
  const waiting = list.filter((c) => c.unsent > 0 && (!c.ready || c.loggedOut));
  const wanted = /^\/w\/([^/?]+)/.exec(typeof window === "undefined" ? "" : wantedPage())?.[1];
  const current = ready.find((c) => c.key === chosen) ?? (ready.length === 1 ? ready[0] : undefined);
  const sorted = [...ready].sort((a, b) => Number(b.slug === wanted) - Number(a.slug === wanted) || b.at - a.at);
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mx-auto flex size-16 items-center justify-center rounded-3xl bg-forest-900 shadow-lift">
          <LogoMark light eager className="h-6" />
        </div>
        <h1 className="mt-5 text-center text-2xl font-bold tracking-tight text-ink">{online ? "SoleSync is reachable again" : "You're offline"}</h1>
        {online && (
          <p className="mt-4 text-center">
            <button type="button" onClick={() => window.location.replace(wantedPage())} className={cn(primarySmall, "h-12 px-6 text-base")}>
              Open SoleSync
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </p>
        )}
        {ready.length > 0 && !current && (
          <section className="card mt-6 overflow-hidden" aria-labelledby="who">
            <h2 id="who" className="border-b border-line px-5 py-4 font-bold text-ink">
              Who is billing?
            </h2>
            <ul className="divide-y divide-line">
              {sorted.map((c) => (
                <li key={c.key}>
                  <button type="button" onClick={() => setChosen(c.key)} className="flex min-h-16 w-full items-center justify-between gap-3 px-5 py-3 text-start hover:bg-mint-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mint-500">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{c.userName}</span>
                      <span className="block truncate text-sm text-muted">
                        {c.shopName}, {c.branchName}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {current && <Pin key={current.key} entry={current} onOpen={() => onOpen(current)} onBack={ready.length > 1 ? () => setChosen(null) : undefined} />}
        {waiting.map((c) => (
          <p key={c.key} className="mt-4 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-ink">
            {c.unsent} {c.unsent === 1 ? "bill" : "bills"} of {c.userName} at {c.shopName} {c.unsent === 1 ? "is" : "are"} safe on this device. {c.userName} has to log in online to send {c.unsent === 1 ? "it" : "them"}.
          </p>
        ))}
        {!online && <p className="mt-6 text-center text-sm text-muted">Everything else in SoleSync needs the internet.</p>}
      </div>
    </main>
  );
}

function Pin({ entry, onOpen, onBack }: { entry: CounterEntry; onOpen: () => void; onBack?: () => void }) {
  const [pin, setPin] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await tryPin(counterDb(entry), pin).catch(() => ({ ok: false as const, message: "This device could not check the PIN. Try again." }));
    setBusy(false);
    setPin("");
    if (r.ok) onOpen();
    else setProblem(r.message);
  };
  return (
    <form onSubmit={submit} className="card mt-6 grid gap-4 p-5 sm:p-6">
      <div>
        <p className="font-bold text-ink">{entry.userName}</p>
        <p className="text-sm text-muted">
          {entry.shopName}, {entry.branchName}
        </p>
      </div>
      <label className="text-sm font-semibold text-ink">
        PIN of this device
        <input autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} aria-invalid={Boolean(problem) || undefined} aria-describedby={problem ? "pin-problem" : undefined} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} className={cn(inputClass, "mt-1.5 h-14 text-center text-2xl font-bold tracking-[0.4em]")} />
      </label>
      {problem && (
        <p id="pin-problem" role="alert" className="text-sm font-semibold text-critical">
          {problem}
        </p>
      )}
      <button type="submit" disabled={busy || pin.length < 6} className={cn(primarySmall, "h-12 text-base")}>
        {busy ? <LatticeLoader className="size-4" /> : <LockKeyhole className="size-4" aria-hidden="true" />}
        Open the counter
      </button>
      {onBack && (
        <button type="button" onClick={onBack} className="text-sm font-semibold text-forest-800 hover:underline">
          Someone else
        </button>
      )}
    </form>
  );
}

// --- The open counter ------------------------------------------------------------------------------

const TABS = [
  ["bill", "New bill"],
  ["bills", "Bills"],
  ["overview", "Overview"],
] as const;

function Workspace({ entry, onLock }: { entry: CounterEntry; onLock: () => void }) {
  const scope = useMemo(() => ({ slug: entry.slug, shopId: entry.shopId, userId: entry.userId, branchId: entry.branchId }), [entry]);
  const db = counterDb(scope);
  const { network } = useConnection();
  const view = useCounterView(scope);
  const now = useNow();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("bill");
  const data = useLive(async () => ({ rules: await db.read("rules"), brands: await db.brands.orderBy("id").toArray(), categories: await db.categories.orderBy("id").toArray() }), db.name);
  useEffect(() => keepSynced(scope), [scope]);

  const lock = useRef(onLock);
  useEffect(() => {
    lock.current = onLock;
  });
  useEffect(() => {
    let last = Date.now();
    const used = () => (last = Date.now());
    const events = ["pointerdown", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, used));
    const timer = setInterval(() => Date.now() - last > IDLE && lock.current(), 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, used));
      clearInterval(timer);
    };
  }, []);

  if (!data?.rules || !view) return <div className="flex min-h-dvh items-center justify-center" aria-busy="true"><LatticeLoader className="size-10 text-mint-600" /></div>;
  const { rules, brands, categories } = data;
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const { stamp, workspace: w } = rules;
  const o = overall(network, view, now);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-line bg-white/90 backdrop-blur-md">
        <div className="h-1" style={{ backgroundColor: w.shop.accent }} aria-hidden="true" />
        <Container>
          <div className="flex h-16 items-center gap-3">
            <LogoMark eager className="h-6" />
            <div className="min-w-0 flex-1">
              <p className="truncate leading-tight font-bold text-ink">{w.shop.name}</p>
              <p className="truncate text-xs text-muted">
                {w.branch.name}, {w.user.name}
              </p>
            </div>
            <span role="status" className={cn("flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ring-1", TONES[o.tone])}>
              <o.icon className="size-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{o.label}</span>
              {view.waiting > 0 && <span className="tabular-nums sm:hidden">{view.waiting}</span>}
            </span>
            <button type="button" onClick={onLock} className={secondarySmall}>
              <Lock className="size-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Lock</span>
            </button>
          </div>
        </Container>
      </header>
      {(network === "online" || network === "slow") && (
        <div className="border-b border-line bg-mint-100">
          <Container>
            <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm text-forest-900">
              <p className="font-semibold">{view.waiting ? "Internet restored. Synchronizing pending bills." : view.attention ? "Internet restored. Some bills need attention." : "Internet restored. Everything is synchronized."}</p>
              <button type="button" onClick={() => window.location.assign(wantedPage() === "/" ? `/w/${entry.slug}/billing` : wantedPage())} className={secondarySmall}>
                Open SoleSync
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            </div>
          </Container>
        </div>
      )}
      <main id="main" className="flex-1">
        <Container className="py-5">
          <nav aria-label="Offline SoleSync">
            <ul className="flex w-max gap-1 rounded-full bg-white/70 p-1 ring-1 ring-line">
              {TABS.map(([key, label]) => (
                <li key={key}>
                  <button type="button" aria-current={tab === key ? "page" : undefined} onClick={() => setTab(key)} className={cn("h-9 rounded-full px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mint-500", tab === key ? "bg-forest-900 text-white" : "text-ink-soft hover:bg-mint-50")}>
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <h1 className="sr-only">{TABS.find(([k]) => k === tab)![1]}</h1>
          {tab === "bill" && (
            <Counter
              only
              scope={scope}
              slug={entry.slug}
              branch={{ id: w.branch.id, name: w.branch.name }}
              storageKey={`solesync.bill.${entry.shopId}.${entry.userId}.${entry.branchId}`}
              setup={{ taxMode: stamp.taxMode, roundOff: stamp.roundOff, chargesGst: stamp.chargesGst, state: stamp.state, discountLimitBp: stamp.discountLimitBp, canChangePrice: stamp.canChangePrice }}
              filters={{ brands: [...brands].sort(byName), categories: [...categories].sort(byName) }}
              initial={null}
              held={null}
              heldCount={0}
              receipt={{ action: w.shop.receipts.action, format: w.shop.receipts.format, language: w.shop.receipts.language }}
            />
          )}
          {tab === "bills" && <Bills db={db} now={now} sales={w.user.role === "staff" ? "Your last bills" : "Last bills at this branch"} at={view.dataAt} />}
          {tab === "overview" && (
            <div className="mt-5 grid gap-5">
              <section className="card p-5 sm:p-6" aria-labelledby="device-title">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 id="device-title" className="font-bold text-ink">
                      On this device, not on the server yet
                    </h2>
                    <p className="mt-1 text-sm text-muted">{o.detail}</p>
                  </div>
                  <SyncButton busy={view.syncing} disabled={isDown(network)} onClick={() => void syncNow(db, { force: true })} />
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Figure label="Bills waiting" value={String(view.waiting)} />
                  <Figure label="Their value" value={formatPaise(view.waitingPaise)} />
                  <Figure label="Last synchronized" value={ago(view.lastSyncAt, now)} />
                  <Figure label="Offline billing until" value={clock(view.expiresAt)} />
                </dl>
              </section>
              <section className="card p-5 sm:p-6" aria-labelledby="server-title">
                <h2 id="server-title" className="font-bold text-ink">
                  {w.dashboard.scope}, as last seen on the server
                </h2>
                <p className="mt-1 text-sm text-muted">From {clock(view.dataAt)}. Bills waiting on this device are not in these figures.</p>
                <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {w.dashboard.metrics.map((m) => (
                    <Figure key={m.key} label={m.label} value={m.format === "inr" ? formatPaise(m.value) : m.value.toLocaleString("en-IN")} />
                  ))}
                </dl>
              </section>
            </div>
          )}
        </Container>
      </main>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-bold wrap-break-word text-ink tabular-nums">{value}</dd>
    </div>
  );
}

function Bills({ db, now, sales, at }: { db: CounterDB; now: number; sales: string; at: number }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const cached = useLive(() => db.serverSales.orderBy("at").reverse().toArray(), db.name);
  return (
    <div className="mt-5 grid items-start gap-5 xl:grid-cols-2">
      <section className="card overflow-hidden" aria-labelledby="local-title">
        <h2 id="local-title" className="border-b border-line px-5 py-4 font-bold text-ink">
          Made offline on this device
        </h2>
        <LocalBills db={db} show="all" now={now} empty="No bill has been made offline on this device." />
      </section>
      {Boolean(cached?.length) && (
        <section className="card overflow-hidden" aria-labelledby="cached-title">
          <div className="border-b border-line px-5 py-4">
            <h2 id="cached-title" className="font-bold text-ink">
              {sales}
            </h2>
            <p className="text-sm text-muted">Copies from {clock(at)}. Later returns or cancellations do not show here.</p>
          </div>
          <ul className="divide-y divide-line">
            {cached!.map(({ id, sale }) => (
              <li key={id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">{sale.number}</p>
                  <p className="text-muted">
                    {clock(Date.parse(sale.createdAt))}, {sale.totals.quantity} {sale.totals.quantity === 1 ? "pair" : "pairs"}
                  </p>
                </div>
                <span className="font-bold text-ink tabular-nums">{formatPaise(sale.totals.totalPaise)}</span>
                <button type="button" onClick={() => setShown({ sale })} className={secondarySmall}>
                  View<span className="sr-only"> {sale.number}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ReceiptDialog db={db} shown={shown} onClose={() => setShown(null)} />
    </div>
  );
}
