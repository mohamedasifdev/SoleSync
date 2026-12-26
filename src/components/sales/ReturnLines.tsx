"use client";

import { inputClass } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { GOODS_CONDITIONS, RETURN_REASONS } from "@/lib/sales/constants";
import { reverseLine } from "@/lib/sales/pricing";
import type { ScanItem } from "@/lib/scanning/contract";

export type SoldLine = { line: number; variantId: string; productName: string; articleNumber: string; colour: string; size: string; quantity: number; returned: number; payablePaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number };
export type ReturnRow = { quantity: number; reason: string; condition: string };
export type ReturnRows = Record<number, ReturnRow>;

export const chosenLines = (rows: ReturnRows) => Object.entries(rows).filter(([, r]) => r.quantity > 0).map(([line, r]) => ({ line: Number(line), ...r }));
export const linesReady = (rows: ReturnRows) => chosenLines(rows).length > 0 && chosenLines(rows).every((l) => l.reason && l.condition);
export const returnTotal = (lines: SoldLine[], rows: ReturnRows) => lines.reduce((s, l) => s + (rows[l.line]?.quantity ? reverseLine(l, l.returned, rows[l.line].quantity).refundPaise : 0), 0);

/** Counts one scanned pair as come back. Only what is on this bill, and not returned before, can be. */
export function scanReturn(i: ScanItem, lines: SoldLine[], rows: ReturnRows): { rows: ReturnRows; tone: "good" | "bad"; text: string } {
  const own = lines.filter((l) => l.variantId === i.variantId);
  if (!own.length) return { rows, tone: "bad", text: "This pair is not on this bill. Nothing was added." };
  const at = own.find((l) => (rows[l.line]?.quantity ?? 0) < l.quantity - l.returned);
  if (!at) return { rows, tone: "bad", text: own.every((l) => l.quantity === l.returned) ? "Every pair of this size was returned before." : "All pairs of this size on the bill are counted already." };
  const row = rows[at.line] ?? { quantity: 0, reason: "", condition: "" };
  return { rows: { ...rows, [at.line]: { ...row, quantity: row.quantity + 1 } }, tone: "good", text: row.reason && row.condition ? "Counted as returned." : "On this bill. Now choose why it came back and its condition." };
}

/** Which pairs came back, why, and in what state. */
export function ReturnLines({ lines, rows, onChange }: { lines: SoldLine[]; rows: ReturnRows; onChange: (r: ReturnRows) => void }) {
  const set = (line: number, part: Partial<ReturnRow>) => onChange({ ...rows, [line]: { ...(rows[line] ?? { quantity: 0, reason: "", condition: "" }), ...part } });
  return (
    <ul className="divide-y divide-line">
      {lines.map((l) => {
        const left = l.quantity - l.returned;
        const r = rows[l.line] ?? { quantity: 0, reason: "", condition: "" };
        const name = `${l.productName}, ${l.colour}, size ${l.size}`;
        return (
          <li key={l.line} className={cn("px-5 py-4 sm:px-6", left === 0 && "opacity-60")}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 basis-52">
                <p className="font-semibold text-ink">{l.productName}</p>
                <p className="text-sm text-muted">
                  {l.colour}, size {l.size}, {l.articleNumber}
                </p>
                <p className="text-sm text-ink-soft">{left === 0 ? "Already returned" : `${left} of ${l.quantity} can be returned, ${formatPaise(reverseLine(l, l.returned, 1).refundPaise)} each`}</p>
              </div>
              {left > 0 && (
                <div className="flex items-center overflow-hidden rounded-xl ring-1 ring-line" role="group" aria-label={`Pairs returned of ${name}`}>
                  <button type="button" aria-label="One less" disabled={r.quantity === 0} onClick={() => set(l.line, { quantity: r.quantity - 1 })} className="size-11 text-lg font-bold text-forest-900 hover:bg-mint-50 disabled:opacity-30">
                    −
                  </button>
                  <output className="w-10 text-center font-bold text-ink tabular-nums">{r.quantity}</output>
                  <button type="button" aria-label="One more" disabled={r.quantity >= left} onClick={() => set(l.line, { quantity: r.quantity + 1 })} className="size-11 text-lg font-bold text-forest-900 hover:bg-mint-50 disabled:opacity-30">
                    +
                  </button>
                </div>
              )}
            </div>
            {r.quantity > 0 && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-sm font-semibold text-ink">
                  Why it came back
                  <select value={r.reason} onChange={(e) => set(l.line, { reason: e.target.value })} className={cn(inputClass, "mt-1")}>
                    <option value="">Choose</option>
                    {RETURN_REASONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-semibold text-ink">
                  Condition
                  <select value={r.condition} onChange={(e) => set(l.line, { condition: e.target.value })} className={cn(inputClass, "mt-1")}>
                    <option value="">Choose</option>
                    {GOODS_CONDITIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-xs font-normal text-muted">{r.condition === "resellable" ? "Goes back into stock." : r.condition ? "Stays out of stock." : "Only resellable pairs go back into stock."}</span>
                </label>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
