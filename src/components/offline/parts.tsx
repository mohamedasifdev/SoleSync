"use client";

import { AlertTriangle, CheckCircle2, Clock3, CloudOff, Eye, RefreshCw, ServerOff, Wifi, WifiOff, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { primarySmall, secondarySmall } from "@/components/workspace/ui";
import { formatPaise } from "@/lib/inventory/constants";
import type { Network } from "@/lib/offline/client/connection";
import type { CounterDB, LocalSale } from "@/lib/offline/client/db";
import { problemText, statusText, type CounterView, type Tone } from "@/lib/offline/client/view";
import { ago, clock, useLive } from "./hooks";
import { ReceiptDialog, type Shown } from "./ReceiptView";

export const TONES: Record<Tone, string> = {
  good: "bg-mint-50 text-forest-800 ring-mint-200",
  busy: "bg-info-soft text-info ring-info/25",
  wait: "bg-warning-soft text-ink ring-warning/30 [&>svg]:text-warning",
  bad: "bg-critical-soft text-ink ring-critical/25 [&>svg]:text-critical",
};
const ICONS: Record<Tone, LucideIcon> = { good: CheckCircle2, busy: RefreshCw, wait: Clock3, bad: AlertTriangle };

/** A state as a word and an icon, never colour alone. */
export function ToneBadge({ tone, icon, children }: { tone: Tone; icon?: LucideIcon; children: ReactNode }) {
  const Icon = icon ?? ICONS[tone];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1", TONES[tone])}>
      <Icon className="size-3.5" aria-hidden="true" />
      {children}
    </span>
  );
}

export type Overall = { label: string; detail: string; tone: Tone; icon: LucideIcon };
/** The one thing worth saying about the connection and the bills right now. */
export function overall(network: Network, v: CounterView | undefined, now: number): Overall {
  const bills = (n: number) => `${n} ${n === 1 ? "bill" : "bills"}`;
  const waiting = v?.waiting ? `${bills(v.waiting)} waiting on this device.` : "";
  if (network === "offline") return { label: "Offline", detail: v?.state === "ready" ? `Billing goes on. ${waiting}` : v?.reason || "Offline billing is not ready on this device.", tone: "wait", icon: WifiOff };
  if (network === "server") return { label: "Server unavailable", detail: `SoleSync does not answer right now. ${waiting}`, tone: "wait", icon: ServerOff };
  if (network === "reconnecting") return { label: "Reconnecting", detail: "Checking the connection.", tone: "busy", icon: RefreshCw };
  if (v?.attention) return { label: v.attention === 1 ? "1 bill needs attention" : `${v.attention} bills need attention`, detail: "They could not be recorded as they are.", tone: "bad", icon: AlertTriangle };
  if (v?.waiting && v.syncing) return { label: "Synchronizing", detail: waiting ? `Sending ${bills(v.waiting)}.` : "", tone: "busy", icon: RefreshCw };
  if (v?.waiting && v.error) return { label: "Synchronization failed", detail: `${v.error.message} ${v.nextTryAt > now ? "It will be tried again." : ""}`, tone: "bad", icon: AlertTriangle };
  if (v?.state === "blocked") return { label: "Offline billing stopped", detail: v.reason, tone: "bad", icon: CloudOff };
  if (v?.waiting) return { label: `${bills(v.waiting)} waiting`, detail: "Synchronizing starts in a moment.", tone: "wait", icon: Clock3 };
  if (network === "slow") return { label: "Slow connection", detail: "Everything works, with some waiting.", tone: "wait", icon: Wifi };
  if (v?.state === "expired") return { label: "Online", detail: "The offline authorization has expired and is being renewed.", tone: "wait", icon: Wifi };
  return { label: network === "checking" ? "Checking" : "Online", detail: v?.state === "ready" ? "All bills are synchronized, and this counter can bill offline." : "", tone: network === "checking" ? "busy" : "good", icon: Wifi };
}

/** Bills made offline on this device. */
export function LocalBills({ db, show, limit = 100, empty, now }: { db: CounterDB; show: "open" | "all"; limit?: number; empty: string; now: number }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const list = useLive(
    () => {
      const all = db.sales.orderBy("sequence").reverse();
      return (show === "open" ? all.filter((s) => s.status !== "synced" && s.status !== "closed") : all).limit(limit).toArray();
    },
    `${db.name}:${show}:${limit}`,
  );
  if (!list) return <div className="m-5 h-16 animate-pulse rounded-xl bg-mint-50" aria-busy="true" aria-label="Loading bills" />;
  if (!list.length) return <p className="px-5 py-8 text-center text-sm text-muted">{empty}</p>;
  return (
    <>
      <ul className="divide-y divide-line">
        {list.map((s) => (
          <BillRow key={s.operationId} sale={s} now={now} onView={() => setShown({ local: s })} />
        ))}
      </ul>
      <ReceiptDialog db={db} shown={shown} onClose={() => setShown(null)} />
    </>
  );
}

function BillRow({ sale: s, now, onView }: { sale: LocalSale; now: number; onView: () => void }) {
  const t = statusText(s);
  const problem = problemText(s);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
      <div className="min-w-0 flex-1 basis-56 text-sm">
        <p className="font-semibold text-ink">
          {s.saleNumber || s.reference}
          {s.saleNumber && <span className="ms-2 text-xs font-normal text-muted">{s.reference}</span>}
        </p>
        <p className="text-muted">
          {clock(s.soldAt)}, {s.totals.quantity} {s.totals.quantity === 1 ? "pair" : "pairs"}
          {s.payload.customer && `, ${s.payload.customer.name}`}
        </p>
        {problem && <p className={cn("mt-1", t.tone === "bad" ? "text-critical" : "text-ink-soft")}>{problem}</p>}
        {s.attempts > 0 && s.status !== "synced" && s.lastTryAt && <p className="text-xs text-muted">Tried {s.attempts} {s.attempts === 1 ? "time" : "times"}, last {ago(s.lastTryAt, now).toLowerCase()}</p>}
      </div>
      <span className="font-bold text-ink tabular-nums">{formatPaise(s.payload.totalPaise)}</span>
      <ToneBadge tone={t.tone}>{t.label}</ToneBadge>
      <button type="button" onClick={onView} className={secondarySmall}>
        <Eye className="size-4" aria-hidden="true" />
        Receipt<span className="sr-only"> of {s.reference}</span>
      </button>
    </li>
  );
}

export function SyncButton({ busy, onClick, children = "Sync now", primary = false, disabled }: { busy: boolean; onClick: () => void; children?: ReactNode; primary?: boolean; disabled?: boolean }) {
  return (
    <button type="button" disabled={busy || disabled} onClick={onClick} className={primary ? primarySmall : secondarySmall}>
      {busy ? <LatticeLoader className="size-4" /> : <RefreshCw className="size-4" aria-hidden="true" />}
      {children}
    </button>
  );
}
