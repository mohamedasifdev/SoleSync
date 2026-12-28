"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { short, show } from "@/lib/reports/format";
import type { Chart, Series } from "@/lib/reports/types";

/**
 * Report charts, drawn from the same figures as the tables. Colours were
 * checked together for colour-blind readers; every series also has its name in
 * a legend and its value in the tooltip, and each chart carries a table for
 * screen readers.
 */
const COLOURS = ["var(--color-chart)", "#e08a1e", "#3b6fc4", "#b0467e"];
const QUIET = "#8fa39a";
const BAND = "#f6dcb8";
const colourOf = (s: Series, i: number) => (s.previous ? QUIET : COLOURS[i % COLOURS.length]);

export function ReportChart({ chart }: { chart: Chart }) {
  return (
    <figure className={cn("card flex min-w-0 flex-col p-5 sm:p-6", chart.wide && "lg:col-span-2")}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-base font-bold text-ink">{chart.title}</span>
        {chart.note && <span className="text-xs text-muted">{chart.note}</span>}
      </figcaption>
      <div className="mt-4 flex min-w-0 flex-1 flex-col">{body(chart)}</div>
    </figure>
  );
}

function body(chart: Chart) {
  switch (chart.kind) {
    case "line":
    case "columns":
      return <Plot chart={chart} />;
    case "bars":
      return <Bars chart={chart} />;
    case "share":
      return <Share chart={chart} />;
    case "heatmap":
      return <Heatmap chart={chart} />;
  }
}

const Nothing = () => <p className="flex min-h-40 flex-1 items-center justify-center text-sm text-muted">Nothing to draw for this period.</p>;

/** A round step so that three or four gridlines cover the range. */
function gridStep(span: number, whole: boolean) {
  const raw = span / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= raw)!;
  return whole ? Math.max(1, Math.ceil(step)) : step;
}

/** Up along the high values, back along the low ones. */
function bandPath(band: { low: (number | null)[]; high: (number | null)[] }, x: (i: number) => number, y: (v: number) => number) {
  const at = band.high.flatMap((h, i) => (h === null || band.low[i] === null ? [] : [i]));
  if (!at.length) return "";
  const point = (i: number, v: number) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
  return `M${at.map((i) => point(i, band.high[i]!)).join("L")}L${[...at].reverse().map((i) => point(i, band.low[i]!)).join("L")}Z`;
}

const H = 240;
const PAD = { top: 10, bottom: 26, left: 52, right: 8 };

function Plot({ chart }: { chart: Extract<Chart, { kind: "line" | "columns" }> }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    o.observe(box.current);
    return () => o.disconnect();
  }, []);

  const { series, labels, ticks, type, band } = chart;
  const values = [...series.flatMap((s) => s.values), ...(band?.high ?? [])].filter((v): v is number => v !== null);
  if (!labels.length || !values.some((v) => v !== 0)) return <Nothing />;

  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  // Rupees are read in round rupees, so the grid steps in them too.
  const unit = type === "money" ? 100 : 1;
  const step = gridStep((high - low) / unit, type === "int") * unit;
  const [bottom, top] = [Math.floor(low / step) * step, Math.ceil(high / step) * step];
  const grid = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step);
  const inner = { w: width - PAD.left - PAD.right, h: H - PAD.top - PAD.bottom };
  const y = (v: number) => PAD.top + ((top - v) / (top - bottom)) * inner.h;
  const slot = inner.w / labels.length;
  const x = (i: number) => PAD.left + slot * (i + 0.5);
  const room = Math.max(...ticks.map((t) => t.length)) * 5.2 + 6;
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(inner.w / room))));
  const bar = Math.min(28, Math.max(2, (slot * 0.72 - 2 * (series.length - 1)) / series.length));

  const move = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (r) setActive(Math.max(0, Math.min(labels.length - 1, Math.floor((clientX - r.left - PAD.left) / slot))));
  };
  const at = active === null || active >= labels.length ? null : active;

  return (
    <>
      {(series.length > 1 || band) && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
          {series.map((s, i) => (
            <li key={s.name} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={cn("inline-block w-3.5 rounded-sm", chart.kind === "line" ? "h-0.5" : "h-2.5 w-2.5")} style={{ backgroundColor: colourOf(s, i) }} />
              {s.name}
            </li>
          ))}
          {band && (
            <li className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ backgroundColor: BAND }} />
              {band.name}
            </li>
          )}
        </ul>
      )}
      <div
        ref={box}
        role="group"
        tabIndex={0}
        aria-label={`${chart.title}. Use the arrow keys to read each point.`}
        className="relative touch-pan-y rounded-lg focus-visible:outline-2 focus-visible:outline-mint-500"
        onPointerMove={(e) => move(e.clientX)}
        onPointerDown={(e) => move(e.clientX)}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          const go = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (e.key === "Escape") setActive(null);
          if (!go) return;
          e.preventDefault();
          setActive(Math.max(0, Math.min(labels.length - 1, (at ?? (go > 0 ? -1 : labels.length)) + go)));
        }}
      >
        <svg width="100%" height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true" className="block overflow-visible">
          {grid.map((g) => (
            <g key={g}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(g)} y2={y(g)} stroke={g === 0 ? "#a9bdb3" : "var(--color-line)"} />
              <text x={PAD.left - 8} y={y(g)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px] tabular-nums">
                {short(g, type)}
              </text>
            </g>
          ))}
          {ticks.map((t, i) => {
            // The newest step always has its name; the others keep clear of it.
            const last = ticks.length - 1;
            if ((last - i) % every) return null;
            return (
              <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className={cn("text-[11px]", at === i ? "fill-ink font-semibold" : "fill-muted")}>
                {t}
              </text>
            );
          })}
          {at !== null && <rect x={x(at) - slot / 2} y={PAD.top} width={slot} height={inner.h} fill="var(--color-mint-100)" opacity={0.7} rx={4} />}
          {band && <path d={bandPath(band, x, y)} fill={BAND} opacity={0.75} />}
          {chart.kind === "columns"
            ? series.map((s, k) =>
                s.values.map((v, i) => {
                  if (!v) return null;
                  const h = Math.max(1, Math.abs(y(v) - y(0)));
                  const r = Math.min(4, bar / 2, h);
                  const left = x(i) - (bar * series.length + 2 * (series.length - 1)) / 2 + k * (bar + 2);
                  // Rounded at the end of the value, square on the baseline.
                  const d = v > 0 ? `M${left} ${y(0)}V${y(0) - h + r}Q${left} ${y(0) - h} ${left + r} ${y(0) - h}H${left + bar - r}Q${left + bar} ${y(0) - h} ${left + bar} ${y(0) - h + r}V${y(0)}Z` : `M${left} ${y(0)}V${y(0) + h - r}Q${left} ${y(0) + h} ${left + r} ${y(0) + h}H${left + bar - r}Q${left + bar} ${y(0) + h} ${left + bar} ${y(0) + h - r}V${y(0)}Z`;
                  return <path key={`${k}-${i}`} d={d} fill={colourOf(s, k)} />;
                }),
              )
            : [...series].reverse().map((s) => {
                const k = series.indexOf(s);
                let pen = false;
                const d = s.values
                  .map((v, i) => {
                    if (v === null) {
                      pen = false;
                      return "";
                    }
                    const part = `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
                    pen = true;
                    return part;
                  })
                  .join("");
                return <path key={s.name} d={d} fill="none" stroke={colourOf(s, k)} strokeWidth={2} strokeDasharray={s.previous ? "4 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />;
              })}
          {at !== null && chart.kind === "line" && series.map((s, k) => (s.values[at] === null || s.values[at] === undefined ? null : <circle key={s.name} cx={x(at)} cy={y(s.values[at]!)} r={4.5} fill={colourOf(s, k)} stroke="white" strokeWidth={2} />))}
        </svg>
        {at !== null && (
          <div className="pointer-events-none absolute top-0 z-10 w-max max-w-56 rounded-xl bg-forest-950 px-3 py-2 text-xs text-white shadow-lift" style={x(at) < width / 2 ? { left: x(at) + slot / 2 + 6 } : { right: width - x(at) + slot / 2 + 6 }}>
            <p className="text-mint-100/80">{labels[at]}</p>
            {series.map((s, i) => (
              <p key={s.name} className="mt-0.5 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2 rounded-full ring-1 ring-white/60" style={{ backgroundColor: colourOf(s, i) }} />
                  {s.name}
                </span>
                <span className="font-bold tabular-nums">{show(s.values[at], type)}</span>
              </p>
            ))}
            {band && band.high[at] !== null && (
              <p className="mt-0.5 flex items-center justify-between gap-3">
                <span>{band.name}</span>
                <span className="font-bold tabular-nums">
                  {show(band.low[at], type)} to {show(band.high[at], type)}
                </span>
              </p>
            )}
          </div>
        )}
        <p className="sr-only" aria-live="polite">
          {at === null ? "" : `${labels[at]}: ${series.map((s) => `${s.name} ${show(s.values[at], type)}`).join(", ")}${band && band.high[at] !== null ? `, ${band.name} ${show(band.low[at], type)} to ${show(band.high[at], type)}` : ""}`}
        </p>
      </div>
      {/* The box is hidden, not the table: a table grows to its content and would widen the page. */}
      <div className="sr-only">
        <table>
          <caption>{chart.title}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              {series.map((s) => (
                <th key={s.name} scope="col">
                  {s.name}
                </th>
              ))}
              {band && <th scope="col">{band.name}</th>}
            </tr>
          </thead>
          <tbody>
            {labels.map((l, i) => (
              <tr key={i}>
                <th scope="row">{l}</th>
                {series.map((s) => (
                  <td key={s.name}>{show(s.values[i], type)}</td>
                ))}
                {band && <td>{band.high[i] === null ? "" : `${show(band.low[i], type)} to ${show(band.high[i], type)}`}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** One measure over names, longest first, each with its figure written beside it. */
function Bars({ chart: { items, type } }: { chart: Extract<Chart, { kind: "bars" }> }) {
  if (!items.length) return <Nothing />;
  const top = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  return (
    <ul className="grid gap-2.5">
      {items.map((i, n) => {
        const inner = (
          <>
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium text-ink" title={i.label}>
                {i.label}
                {i.sub && <span className="font-normal text-muted"> {i.sub}</span>}
              </span>
              <span className="shrink-0 font-semibold text-ink tabular-nums">{show(i.value, type)}</span>
            </span>
            <span aria-hidden="true" className="mt-1 block h-2 rounded-full bg-mint-100">
              <span className="block h-full rounded-full" style={{ width: `${Math.max(1.5, (Math.abs(i.value) / top) * 100)}%`, backgroundColor: i.value < 0 ? "var(--color-critical)" : COLOURS[0] }} />
            </span>
          </>
        );
        return (
          <li key={`${i.label}-${n}`}>
            {i.href ? (
              <Link href={i.href} className="block rounded-md hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
                {inner}
              </Link>
            ) : (
              inner
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Parts of a whole as one bar, with each part named and written out below. */
function Share({ chart: { items, type } }: { chart: Extract<Chart, { kind: "share" }> }) {
  const total = items.reduce((n, i) => n + Math.max(0, i.value), 0);
  if (!total) return <Nothing />;
  const GREYS = ["#8fa39a", "#b3c2bb", "#ccd7d1"];
  const colour = (i: number) => COLOURS[i] ?? GREYS[(i - COLOURS.length) % GREYS.length];
  return (
    <>
      <div aria-hidden="true" className="flex h-7 gap-0.5 overflow-hidden rounded-lg">
        {items.map((i, n) => (i.value > 0 ? <span key={i.label} title={`${i.label}: ${show(i.value, type)}`} style={{ flexGrow: i.value, backgroundColor: colour(n) }} className="min-w-0.5 basis-0" /> : null))}
      </div>
      <ul className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        {items.map((i, n) => (
          <li key={i.label} className="flex items-baseline gap-2">
            <span aria-hidden="true" className="size-2.5 shrink-0 self-center rounded-sm" style={{ backgroundColor: colour(n) }} />
            <span className="min-w-0 flex-1 truncate text-ink-soft">{i.label}</span>
            <span className="font-semibold text-ink tabular-nums">{show(i.value, type)}</span>
            <span className="w-12 text-end text-muted tabular-nums">{show(Math.round((i.value / total) * 1000) / 10, "pct")}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Light to dark in one hue; every square also holds its figure. */
function Heatmap({ chart: { rows, columns, values, type, rowName, columnName, title } }: { chart: Extract<Chart, { kind: "heatmap" }> }) {
  const top = Math.max(0, ...values.flat().map((v) => v ?? 0));
  if (!rows.length) return <Nothing />;
  const shade = (v: number | null) => {
    if (v === null) return { className: "bg-canvas/40 text-muted", style: undefined };
    const k = top > 0 ? Math.max(0, v) / top : 0;
    return { className: k > 0.55 ? "text-white" : "text-ink", style: { backgroundColor: `color-mix(in oklab, #14704a ${Math.round(k * 100)}%, #f3faf6)` } };
  };
  return (
    <>
      <div className="relative overflow-x-auto">
        <table className="w-full border-separate border-spacing-0.5 text-sm">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="text-xs text-muted">
              <th scope="col" className="sticky start-0 bg-white pe-3 text-start font-medium">
                {rowName} <span className="sr-only">by {columnName}</span>
              </th>
              {columns.map((c) => (
                <th key={c} scope="col" className="min-w-14 px-1 pb-1 text-center font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r}>
                <th scope="row" className="sticky start-0 max-w-36 truncate bg-white pe-3 text-start font-medium text-ink" title={r}>
                  {r}
                </th>
                {columns.map((c, j) => {
                  const v = values[i][j];
                  const s = shade(v);
                  return (
                    <td key={c} title={`${r}, ${columnName.toLowerCase()} ${c}: ${show(v, type)}`} className={cn("h-10 rounded-md px-1 text-center tabular-nums", s.className)} style={s.style}>
                      {v === null ? <span aria-label="Not sold or stocked">·</span> : type === "money" ? short(v, "money") : show(v, type)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 flex items-center gap-2 text-xs text-muted" aria-hidden="true">
        Less
        <span className="h-2 w-28 rounded-full" style={{ background: "linear-gradient(to right in oklab, #f3faf6, #14704a)" }} />
        More
      </p>
    </>
  );
}
