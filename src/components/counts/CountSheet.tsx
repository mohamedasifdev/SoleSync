"use client";

import { AlertTriangle, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approveCountAction, cancelCountAction, recheckCountAction, recordCountAction, removeCountEntryAction, sendBackCountAction, submitCountAction, type BarcodeResult } from "@/app/actions/barcodes";
import { Dialog, Swatch } from "@/components/inventory/kit";
import { ScanBar, type ScanFeedback } from "@/components/scanner/ScanBar";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, TextInput, dangerSmall, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import type { CountDetail, CountLine } from "@/lib/counts/counts";
import { compareSizes, countFormat } from "@/lib/inventory/constants";
import type { ScanItem } from "@/lib/scanning/contract";

type View = "all" | "different" | "missing" | "extra" | "recount" | "uncounted";
const OFFLINE: BarcodeResult = { ok: false, message: "We couldn't reach the server. Try again; nothing is counted twice." };
const n = (v: number) => countFormat.format(v);
const signed = (v: number) => (v > 0 ? `+${n(v)}` : n(v));

/** Counting, comparing and approving, on one page. Every scan is saved as it is made, so a count can be left and resumed on any device. */
export function CountSheet({ slug, count, can }: { slug: string; count: CountDetail; can: { manage: boolean; approve: boolean } }) {
  const router = useRouter();
  // Answers to this person's scans, laid over what the page was loaded with until it is loaded again.
  const [fresh, setFresh] = useState<{ base: CountLine[]; lines: Map<string, CountLine> }>({ base: count.lines, lines: new Map() });
  const [view, setView] = useState<View>("all");
  const [q, setQ] = useState("");
  const [dialog, setDialog] = useState<null | "submit" | "approve" | "back" | "cancel">(null);
  const [text, setText] = useState("");
  const [zero, setZero] = useState<"skip" | "zero" | "">("");
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const [pending, start] = useTransition();
  const open = (count.status === "draft" || count.status === "in_progress") && can.manage;
  const reviewing = count.status === "submitted" || count.status === "approved";
  const over = fresh.base === count.lines ? fresh.lines : new Map<string, CountLine>();
  const known = new Set(count.lines.map((l) => l.variantId));
  const lines = [...[...over.values()].filter((l) => !known.has(l.variantId)), ...count.lines.map((l) => over.get(l.variantId) ?? l)];
  const merge = (list: CountLine[] | undefined) => {
    if (list?.length) setFresh((f) => ({ base: count.lines, lines: new Map([...(f.base === count.lines ? f.lines : []), ...list.map((l) => [l.variantId, l] as const)]) }));
  };
  const totals = { counted: lines.reduce((s, l) => s + l.counted, 0), system: lines.reduce((s, l) => s + l.system, 0), missing: lines.reduce((s, l) => s + Math.max(0, -l.difference), 0), extra: lines.reduce((s, l) => s + Math.max(0, l.difference), 0) };
  const stale = lines.filter((l) => l.stale);
  const counted = new Set(lines.map((l) => l.variantId));
  const uncounted = count.uncounted.rows.filter((u) => !counted.has(u.variantId));
  const uncountedSizes = Math.max(0, count.uncounted.sizes - (count.uncounted.rows.length - uncounted.length));

  const act = (fn: () => Promise<BarcodeResult>) =>
    start(async () => {
      const r = await fn().catch(() => OFFLINE);
      setResult(r);
      if (r.ok) {
        merge(r.lines);
        setDialog(null);
        setText("");
      }
    });
  const onScan = async (i: ScanItem, e: { eventId: string }): Promise<ScanFeedback> => {
    // The same event is tried once more after a lost answer; the server counts it once.
    const send = () => recordCountAction(slug, { id: count.id, entries: [{ how: "add", eventId: e.eventId, variantId: i.variantId, quantity: 1 }] });
    const r = await send().catch(() => send().catch(() => OFFLINE));
    merge(r.lines);
    if (!r.ok) {
      if (r !== OFFLINE) router.refresh();
      return { tone: "bad", text: r.message ?? "Not counted. Scan it again." };
    }
    return { tone: "good", text: `${r.lines?.find((l) => l.variantId === i.variantId)?.counted ?? 1} counted.` };
  };
  const setCounted = async (l: Pick<CountLine, "variantId">, quantity: number) => {
    const r = await recordCountAction(slug, { id: count.id, entries: [{ how: "set", variantId: l.variantId, quantity }] }).catch(() => OFFLINE);
    merge(r.lines);
    setResult(r.ok ? null : r);
  };

  const views: [View, string, number][] = [
    ["all", "Counted", lines.length],
    ["different", "Different", lines.filter((l) => l.difference).length],
    ["missing", "Missing pairs", lines.filter((l) => l.difference < 0).length],
    ["extra", "Extra pairs", lines.filter((l) => l.difference > 0).length],
    ...(stale.length ? [["recount", "Count again", stale.length] as [View, string, number]] : []),
    ...(count.status !== "approved" && count.status !== "cancelled" ? [["uncounted", "Not counted", uncountedSizes] as [View, string, number]] : []),
  ];
  const term = q.trim().toLowerCase();
  const fits = (l: { articleNumber: string; productName: string; sku: string; colour: string }) => !term || `${l.articleNumber} ${l.productName} ${l.sku} ${l.colour}`.toLowerCase().includes(term);
  const shown = lines.filter((l) => fits(l) && (view === "all" || (view === "different" ? l.difference !== 0 : view === "missing" ? l.difference < 0 : view === "extra" ? l.difference > 0 : l.stale)));
  const groups = [...new Set(shown.map((l) => l.productId))];

  return (
    <>
      {open && <ScanBar slug={slug} branchId={count.branchId} workflow="count" enabled={!dialog && !pending} hint={`Scan every pair on the shelf at ${count.branch}. Each scan is saved.`} onItem={onScan} className="mt-6" />}

      <section aria-label="Totals" className="card mt-5 grid grid-cols-2 overflow-hidden sm:grid-cols-4">
        {(
          [
            ["Pairs counted", n(totals.counted), ""],
            ["In SoleSync", n(totals.system), ""],
            ["Missing", n(totals.missing), totals.missing ? "text-critical" : ""],
            ["Extra", n(totals.extra), totals.extra ? "text-warning" : ""],
          ] as const
        ).map(([label, value, tone], i) => (
          <div key={label} className={cn("border-line p-4 sm:p-5", i % 2 === 1 && "border-s", i > 1 && "border-t sm:border-t-0", i === 2 && "sm:border-s")}>
            <p className="text-sm text-muted">{label}</p>
            <p className={cn("mt-1 text-2xl font-bold tabular-nums", tone || "text-ink")}>{value}</p>
          </div>
        ))}
      </section>

      {stale.length > 0 && (
        <p className="mt-4 flex items-start gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-ink">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          Stock of {stale.length} {stale.length === 1 ? "size" : "sizes"} moved after counting, through a sale or delivery. Count {stale.length === 1 ? "it" : "them"} again before {reviewing ? "approving" : "submitting"}.
        </p>
      )}
      {!dialog && <Notice result={result} className="mt-4" />}

      <section aria-label="Sizes" className="card mt-4 min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3 sm:px-5">
          <div role="tablist" aria-label="Show" className="flex flex-wrap gap-1">
            {views.map(([v, label, c]) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cn("h-9 rounded-full px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mint-500", view === v ? "bg-forest-900 text-white" : "text-ink-soft hover:bg-mint-50")}>
                {label} <span className="tabular-nums opacity-70">{n(c)}</span>
              </button>
            ))}
          </div>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find in this count" placeholder="Find in this count" className={cn(inputClass, "ms-auto h-9 w-full sm:w-52")} />
        </div>
        {view === "uncounted" ? (
          uncounted.filter(fits).length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted">Every size with stock here has been counted.</p>
          ) : (
            <ul className="divide-y divide-line">
              {uncounted.filter(fits).map((u) => (
                <li key={u.variantId} className="flex items-center gap-3 px-4 py-2.5 text-sm sm:px-5">
                  <Swatch hex={u.colourHex} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">
                      {u.articleNumber} {u.productName}
                    </span>
                    <span className="text-muted">
                      {u.colour}, size {u.size}
                    </span>
                  </span>
                  <span className="text-ink-soft tabular-nums">{n(u.quantity)} in SoleSync</span>
                  {open && (
                    <button type="button" disabled={pending} className={secondarySmall} onClick={() => act(async () => (setView("all"), recordCountAction(slug, { id: count.id, entries: [{ how: "set", variantId: u.variantId, quantity: 0 }] })))}>
                      None found
                    </button>
                  )}
                </li>
              ))}
              {uncountedSizes > uncounted.length && <li className="px-5 py-3 text-sm text-muted">And {n(uncountedSizes - uncounted.length)} more.</li>}
            </ul>
          )
        ) : shown.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">{lines.length ? "Nothing here." : open ? "Nothing counted yet. Scan the first pair." : "Nothing was counted."}</p>
        ) : (
          groups.map((pid) => {
            const own = shown.filter((l) => l.productId === pid).sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size));
            return (
              <div key={pid} className="border-b border-line last:border-0">
                <h3 className="bg-mint-50/60 px-4 py-2 text-sm font-semibold text-ink sm:px-5">
                  {own[0].articleNumber} <span className="font-normal text-ink-soft">{own[0].productName}</span>
                </h3>
                <ul className="divide-y divide-line/70">
                  {own.map((l) => (
                    <Row key={l.variantId} line={l} open={open} pending={pending} onSet={(v) => setCounted(l, v)} onRecount={(v) => act(() => recheckCountAction(slug, count.id, l.variantId, v))} onRemove={() => act(() => removeCountEntryAction(slug, count.id, l.variantId))} />
                  ))}
                </ul>
              </div>
            );
          })
        )}
      </section>

      {(open || (count.status === "submitted" && (can.approve || can.manage))) && (
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {(open || can.approve) && (
            <button type="button" className={cn(dangerSmall, "me-auto")} onClick={() => (setResult(null), setText(""), setDialog("cancel"))}>
              Cancel count
            </button>
          )}
          {open && (
            <button type="button" disabled={!lines.length} className={cn(primarySmall, "h-11 px-5")} onClick={() => (setResult(null), setText(""), setZero(uncountedSizes ? "" : "skip"), setDialog("submit"))}>
              Submit for approval
            </button>
          )}
          {count.status === "submitted" && can.approve && (
            <>
              <button type="button" className={cn(secondarySmall, "h-11 px-5")} onClick={() => (setResult(null), setText(""), setDialog("back"))}>
                Send back
              </button>
              <button type="button" disabled={stale.length > 0} className={cn(primarySmall, "h-11 px-5")} onClick={() => (setResult(null), setText(""), setDialog("approve"))}>
                Approve and correct stock
              </button>
            </>
          )}
          {count.status === "submitted" && !can.approve && <p className="text-sm text-muted">Waiting for someone who can approve stock counts.</p>}
        </div>
      )}

      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={{ submit: "Submit this count?", approve: "Correct the stock?", back: "Send back for recounting?", cancel: "Cancel this count?" }[dialog ?? "submit"]}
        size="sm"
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={() => setDialog(null)}>
              {dialog === "cancel" ? "Keep count" : "Not yet"}
            </button>
            <button
              type="button"
              disabled={pending || (dialog === "submit" ? !zero : text.trim().length < 3)}
              className={cn(primarySmall, dialog === "cancel" && "bg-critical hover:bg-critical/90")}
              onClick={() =>
                act(() =>
                  dialog === "submit"
                    ? submitCountAction(slug, { id: count.id, uncounted: zero || "skip", note: text })
                    : dialog === "approve"
                      ? approveCountAction(slug, count.id, text)
                      : dialog === "back"
                        ? sendBackCountAction(slug, count.id, text)
                        : cancelCountAction(slug, count.id, text),
                )
              }
            >
              {pending && <LatticeLoader className="size-4" />}
              {{ submit: "Submit", approve: "Approve", back: "Send back", cancel: "Cancel count" }[dialog ?? "submit"]}
            </button>
          </>
        }
      >
        <div className="grid gap-4 text-sm text-ink-soft">
          {dialog === "submit" && (
            <>
              <p>
                {n(totals.counted)} pairs counted: {n(totals.missing)} missing, {n(totals.extra)} extra. Stock does not change until this is approved.
              </p>
              {uncountedSizes > 0 && (
                <fieldset>
                  <legend className="font-semibold text-ink">
                    {n(uncountedSizes)} {uncountedSizes === 1 ? "size has" : "sizes have"} stock but {uncountedSizes === 1 ? "was" : "were"} not counted
                  </legend>
                  {(
                    [
                      ["skip", "Leave them as they are"],
                      ["zero", "They were not found: set them to 0"],
                    ] as const
                  ).map(([v, label]) => (
                    <label key={v} className="mt-1 flex min-h-10 items-center gap-2.5">
                      <input type="radio" name="uncounted" checked={zero === v} onChange={() => setZero(v)} className="size-4 accent-forest-800" />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}
            </>
          )}
          {dialog === "approve" && (
            <p>
              Stock at {count.branch} is set to the counted figures: {n(totals.missing)} pairs taken out and {n(totals.extra)} added, recorded in the stock history. This cannot be undone.
            </p>
          )}
          {dialog === "cancel" && <p>What was counted is kept for reference, but the count cannot be continued. Stock does not change.</p>}
          <TextInput label={dialog === "submit" ? "Note (optional)" : "Reason"} maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />
          {result && !result.ok && <Notice result={result} />}
        </div>
      </Dialog>
    </>
  );
}

function Row({ line: l, open, pending, onSet, onRecount, onRemove }: { line: CountLine; open: boolean; pending: boolean; onSet: (n: number) => void; onRecount: (n: number) => void; onRemove: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft !== null && draft !== "" && Number(draft) !== l.counted) onSet(Number(draft));
    setDraft(null);
  };
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 text-sm sm:px-5">
      <span className="flex min-w-0 flex-1 basis-36 items-center gap-2 text-ink">
        <Swatch hex={l.colourHex} />
        {l.colour}, size {l.size}
      </span>
      {open ? (
        <input
          inputMode="numeric"
          aria-label={`Pairs counted, ${l.articleNumber}, ${l.colour}, size ${l.size}`}
          value={draft ?? String(l.counted)}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 5))}
          onBlur={l.stale ? undefined : save}
          onKeyDown={(e) => e.key === "Enter" && !l.stale && save()}
          className="h-10 w-16 rounded-lg bg-white text-center font-semibold text-ink tabular-nums ring-1 ring-line focus:ring-2 focus:ring-mint-500 focus:outline-none"
        />
      ) : (
        <span className="w-16 text-center font-semibold text-ink tabular-nums">{l.counted}</span>
      )}
      <span className="w-16 text-muted tabular-nums">of {l.system}</span>
      <span className={cn("w-12 text-end font-semibold tabular-nums", l.difference < 0 ? "text-critical" : l.difference > 0 ? "text-warning" : "text-muted")}>{l.difference === 0 ? "OK" : signed(l.difference)}</span>
      {l.stale && open ? (
        <button
          type="button"
          disabled={pending}
          className={secondarySmall}
          onClick={() => {
            onRecount(Number(draft ?? l.counted));
            setDraft(null);
          }}
        >
          Save recount (stock is now {l.now})
        </button>
      ) : l.stale ? (
        <span className="basis-full text-end font-semibold text-warning">Stock is now {l.now}</span>
      ) : null}
      {open && (
        <button type="button" disabled={pending} onClick={onRemove} aria-label={`Take ${l.colour}, size ${l.size} out of the count`} className="inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-critical-soft hover:text-critical">
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
