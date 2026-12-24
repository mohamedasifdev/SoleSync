"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import type { RevenuePoint } from "@/lib/demo-data";
import { useElementWidth } from "@/hooks/useElementWidth";
import { formatInr, formatInrShort } from "@/lib/format";

const HEIGHT = 220;
const PAD = { top: 16, right: 22, bottom: 28, left: 56 };

function niceMax(value: number) {
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil((value * 1.1) / step) * step;
}

export function RevenueChart({ data, caption }: { data: RevenuePoint[]; caption: string }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const max = niceMax(Math.max(...data.map((d) => d.value)));
  const innerW = Math.max(width - PAD.left - PAD.right, 1);
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;

  const line = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(d.value)}`).join(" ");
  const area = `${line} L${x(data.length - 1)},${PAD.top + innerH} L${x(0)},${PAD.top + innerH} Z`;
  const ticks = [0, max / 2, max];

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const ratio = (px - PAD.left) / innerW;
    const idx = Math.round(ratio * (data.length - 1));
    setActive(Math.min(Math.max(idx, 0), data.length - 1));
  };

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    setActive((cur) => {
      const start = cur ?? (e.key === "ArrowRight" ? -1 : data.length);
      const next = start + (e.key === "ArrowRight" ? 1 : -1);
      return Math.min(Math.max(next, 0), data.length - 1);
    });
  };

  const point = active !== null ? data[active] : null;
  const tooltipLeft = active !== null ? Math.min(Math.max(x(active), 70), width - 70) : 0;

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={HEIGHT}
        className="block touch-pan-y outline-none focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-mint-500"
        role="img"
        aria-label={`${caption}. Use left and right arrow keys to read values.`}
        tabIndex={0}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        <defs>
          <linearGradient id="revenue-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--color-chart)" stopOpacity="0.18" />
            <stop offset="1" stopColor="var(--color-chart)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={PAD.left + innerW}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--color-line)"
              strokeDasharray={t === 0 ? undefined : "3 4"}
            />
            <text x={PAD.left - 18} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px]">
              {formatInrShort(t)}
            </text>
          </g>
        ))}

        {data.map((d, i) => (
          <text
            key={d.label}
            x={x(i)}
            y={HEIGHT - 6}
            textAnchor="middle"
            className={active === i ? "fill-ink text-[11px] font-semibold" : "fill-muted text-[11px]"}
          >
            {d.label}
          </text>
        ))}

        <path d={area} fill="url(#revenue-fill)" />
        <path d={line} fill="none" stroke="var(--color-chart)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

        {active !== null && (
          <g>
            <line
              x1={x(active)}
              x2={x(active)}
              y1={PAD.top}
              y2={PAD.top + innerH}
              stroke="var(--color-forest-900)"
              strokeOpacity={0.25}
            />
            <circle cx={x(active)} cy={y(data[active].value)} r={5} fill="var(--color-chart)" stroke="white" strokeWidth={2} />
          </g>
        )}
      </svg>

      {point && (
        <div
          className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-xl bg-forest-950 px-3 py-2 text-center text-white shadow-lift"
          style={{ left: tooltipLeft }}
          aria-hidden="true"
        >
          <p className="text-xs text-mint-100/70">{point.label}</p>
          <p className="text-sm font-bold tabular-nums">{formatInr(point.value)}</p>
        </div>
      )}

      {/* Live value for keyboard / screen-reader users */}
      <p className="sr-only" aria-live="polite">
        {point ? `${point.label}: ${formatInr(point.value)}` : ""}
      </p>

      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <th scope="row">{d.label}</th>
              <td>{formatInr(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
