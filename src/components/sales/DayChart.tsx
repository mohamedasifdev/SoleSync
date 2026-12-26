"use client";

import { useId, useState } from "react";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";

type Day = { date: string; netPaise: number };

const at = (date: string) => new Date(`${date}T00:00:00Z`);
const label = (date: string, options: Intl.DateTimeFormatOptions) => at(date).toLocaleDateString("en-IN", { timeZone: "UTC", ...options });
const short = (paise: number) => (paise < 0 ? "−₹" : "₹") + new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(Math.abs(paise) / 100);

/** A round number of rupees at or above the value, for the top gridline. */
function roundUp(paise: number) {
  if (paise <= 0) return 0;
  const power = 10 ** Math.floor(Math.log10(paise));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= paise)!;
}

/** Net sales for each day as columns. Days with more returned than sold drop below the baseline. */
export function DayChart({ days }: { days: Day[] }) {
  const tip = useId();
  const [at_, setAt] = useState<number | null>(null);
  const top = roundUp(Math.max(0, ...days.map((d) => d.netPaise)));
  const bottom = roundUp(Math.max(0, ...days.map((d) => -d.netPaise)));
  const span = top + bottom || 1;
  const zero = (top / span) * 100;
  const every = Math.ceil(days.length / 8);
  const shown = at_ === null ? null : days[at_];
  const full: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" };
  return (
    <figure className="flex flex-1 flex-col">
      <figcaption id={tip} className="min-h-10 text-sm text-muted" aria-live="off">
        {shown ? (
          <>
            {label(shown.date, full)} <span className="block text-base font-bold text-ink tabular-nums">{formatPaise(shown.netPaise)}</span>
          </>
        ) : (
          <>
            Net sales, {label(days[0].date, full)} to {label(days.at(-1)!.date, full)}
            <span className="block text-base font-bold text-ink tabular-nums">{formatPaise(days.reduce((s, d) => s + d.netPaise, 0))}</span>
          </>
        )}
      </figcaption>
      <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2" aria-hidden="true" onPointerLeave={() => setAt(null)}>
        <div className="relative w-12 text-end text-xs text-muted tabular-nums">
          {top > 0 && <span className="absolute end-0 top-0 -translate-y-1/2">{short(top)}</span>}
          <span className="absolute end-0 -translate-y-1/2" style={{ top: `${zero}%` }}>
            ₹0
          </span>
          {bottom > 0 && <span className="absolute end-0 bottom-0 translate-y-1/2">{short(-bottom)}</span>}
        </div>
        <div className="relative h-44 sm:h-52">
          {top > 0 && <div className="absolute inset-x-0 top-0 border-t border-line" />}
          {top > 0 && <div className="absolute inset-x-0 border-t border-line" style={{ top: `${zero / 2}%` }} />}
          <div className="absolute inset-0 flex">
            {days.map((d, i) => {
              const h = (Math.abs(d.netPaise) / span) * 100;
              return (
                <div key={d.date} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} className={cn("relative h-full flex-1 rounded-md", at_ === i && "bg-mint-50")}>
                  {d.netPaise !== 0 && (
                    <div
                      className={cn("absolute left-1/2 w-[62%] max-w-6 min-w-1 -translate-x-1/2 bg-chart", d.netPaise > 0 ? "rounded-t" : "rounded-b")}
                      style={d.netPaise > 0 ? { bottom: `${100 - zero}%`, height: `max(2px, ${h}%)` } : { top: `${zero}%`, height: `max(2px, ${h}%)` }}
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className="absolute inset-x-0 border-t border-ink/30" style={{ top: `${zero}%` }} />
        </div>
        <span />
        <div className="mt-2 flex text-xs text-muted">
          {days.map((d, i) => (
            <span key={d.date} className="flex-1 overflow-visible text-center whitespace-nowrap">
              {(days.length - 1 - i) % every === 0 && <span className={cn("relative left-1/2 inline-block -translate-x-1/2", every > 1 && ((days.length - 1 - i) / every) % 2 === 1 && "max-sm:hidden")}>{label(d.date, days.length <= 7 ? { weekday: "short" } : { day: "numeric", month: "short" })}</span>}
            </span>
          ))}
        </div>
      </div>
      <table className="sr-only">
        <caption>Net sales by day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Net sales</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <th scope="row">{label(d.date, full)}</th>
              <td>{formatPaise(d.netPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
