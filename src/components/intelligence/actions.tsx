"use client";

import { Check, Eye, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { addEventAction, calculateAction, removeEventAction, savePlanAction, setAlertAction, type IntelResult } from "@/app/actions/intelligence";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { SubmitButton } from "@/components/purchases/controls";
import { FieldShell, Notice } from "@/components/workspace/ui";
import { inputClass, primarySmall, secondarySmall, smallButton } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import type { ShopEvent } from "@/lib/intelligence/settings";
import { formatDate } from "@/lib/purchases/constants";

const LOST = "We couldn't reach the server. Check your connection and try again.";
function useAction(onDone?: () => void) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<IntelResult | null>(null);
  const run = (action: () => Promise<IntelResult>) =>
    start(async () => {
      try {
        const r = await action();
        setResult(r);
        if (r.ok) onDone?.();
      } catch {
        setResult({ ok: false, message: LOST });
      }
    });
  return { pending, result, run };
}

/** auto: the first visit of a day calculates by itself. The page can be read meanwhile, with its old date on it. */
export function Calculate({ slug, auto, first }: { slug: string; auto: boolean; first?: boolean }) {
  const { pending, result, run } = useAction();
  const begun = useRef(false);
  useEffect(() => {
    // One attempt per page view: a failure is told, not repeated.
    if (!auto || begun.current) return;
    begun.current = true;
    run(() => calculateAction(slug, "visit"));
  });
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} onClick={() => run(() => calculateAction(slug, "manual"))} className={first ? primarySmall : secondarySmall}>
        {pending ? <LatticeLoader className="size-4" /> : <RefreshCw className="size-4" aria-hidden="true" />}
        {pending ? "Calculating" : first ? "Calculate now" : "Calculate again"}
      </button>
      <span role="status" className={cn("text-sm", result && !result.ok ? "text-critical" : "sr-only")}>
        {pending ? "Calculating the forecast." : result?.message}
      </span>
    </span>
  );
}

export function AlertButtons({ slug, id, status }: { slug: string; id: string; status: string }) {
  const { pending, result, run } = useAction();
  const set = (s: "open" | "acknowledged" | "dismissed" | "resolved") => run(() => setAlertAction(slug, id, s));
  const quiet = cn(smallButton, "text-ink-soft hover:bg-mint-50 hover:text-ink");
  return (
    <div className="flex flex-wrap items-center gap-1">
      {status === "open" || status === "acknowledged" ? (
        <>
          <button type="button" disabled={pending} onClick={() => set("resolved")} className={cn(secondarySmall, "me-1")}>
            <Check className="size-4" aria-hidden="true" />
            Done
          </button>
          {status === "open" && (
            <button type="button" disabled={pending} onClick={() => set("acknowledged")} className={quiet}>
              <Eye className="size-4" aria-hidden="true" />
              Seen
            </button>
          )}
          <button type="button" disabled={pending} onClick={() => set("dismissed")} className={quiet}>
            <X className="size-4" aria-hidden="true" />
            Dismiss
          </button>
        </>
      ) : (
        <button type="button" disabled={pending} onClick={() => set("open")} className={secondarySmall}>
          Open again
        </button>
      )}
      {result && !result.ok && (
        <p role="status" className="basis-full text-sm text-critical">
          {result.message}
        </p>
      )}
    </div>
  );
}

export function PlanForm({ slug, leadDays, coverDays }: { slug: string; leadDays: number; coverDays: number }) {
  const [v, setV] = useState({ leadDays: String(leadDays), coverDays: String(coverDays) });
  const { pending, result, run } = useAction();
  const field = (key: "leadDays" | "coverDays", label: string, hint: string) => (
    <FieldShell label={label} hint={hint} error={result && !result.ok ? result.fieldErrors?.[key] : undefined}>
      {(id, by) => (
        <span className="flex items-center gap-2 text-sm text-muted">
          <input id={id} aria-describedby={by} inputMode="numeric" value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} className={cn(inputClass, "w-24! text-end tabular-nums")} />
          days
        </span>
      )}
    </FieldShell>
  );
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => savePlanAction(slug, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim() === "" ? NaN : Number(x)]))));
      }}
    >
      {field("leadDays", "Usual delivery time", "Used until SoleSync can learn it from purchase orders and their deliveries.")}
      {field("coverDays", "An order should last", "Days of sales to buy for, counted from the day the goods arrive.")}
      {result && !result.fieldErrors && <Notice result={result} />}
      <div>
        <SubmitButton pending={pending}>Save</SubmitButton>
      </div>
    </form>
  );
}

export function EventsForm({ slug, events }: { slug: string; events: (ShopEvent & { effect: string })[] }) {
  const empty = { name: "", from: "", to: "" };
  const [v, setV] = useState(empty);
  const { pending, result, run } = useAction(() => setV(empty));
  const error = (k: string) => (result && !result.ok ? result.fieldErrors?.[k] : undefined);
  return (
    <div>
      {events.length > 0 && (
        <ul className="mb-5 divide-y divide-line border-y border-line">
          {events.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{e.name}</p>
                <p className="text-muted">
                  {formatDate(e.from)}
                  {e.to !== e.from && ` to ${formatDate(e.to)}`}. {e.effect}
                </p>
              </div>
              <button type="button" disabled={pending} aria-label={`Remove ${e.name}, ${formatDate(e.from)}`} onClick={() => run(() => removeEventAction(slug, e.id))} className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-critical-soft hover:text-critical focus-visible:outline-2 focus-visible:outline-mint-500">
                <Trash2 className="size-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => addEventAction(slug, { ...v, to: v.to || v.from }));
        }}
      >
        <FieldShell label="Name" error={error("name")} className="sm:col-span-2">
          {(id, by) => <input id={id} aria-describedby={by} value={v.name} maxLength={60} placeholder="Diwali sales" onChange={(e) => setV({ ...v, name: e.target.value })} className={inputClass} />}
        </FieldShell>
        <FieldShell label="First day" error={error("from")}>
          {(id, by) => <input id={id} aria-describedby={by} type="date" value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} className={inputClass} />}
        </FieldShell>
        <FieldShell label="Last day" error={error("to")}>
          {(id, by) => <input id={id} aria-describedby={by} type="date" value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} className={inputClass} />}
        </FieldShell>
        <div className="sm:col-span-2">
          {result && !result.fieldErrors && <Notice result={result} className="mb-3" />}
          <SubmitButton pending={pending}>Add dates</SubmitButton>
        </div>
      </form>
    </div>
  );
}
