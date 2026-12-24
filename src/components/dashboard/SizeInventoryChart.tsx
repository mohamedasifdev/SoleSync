"use client";

import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { LOW_STOCK_THRESHOLD, type InventoryProduct } from "@/lib/demo-data";
import { cn } from "@/lib/cn";

const BAR_AREA_HEIGHT = 128; // px

export function SizeInventoryChart({ products }: { products: InventoryProduct[] }) {
  const [productId, setProductId] = useState(products[0].id);
  const product = products.find((p) => p.id === productId) ?? products[0];
  const max = Math.max(...products.flatMap((p) => p.sizes.map((s) => s.units)));
  const thresholdPct = (LOW_STOCK_THRESHOLD / max) * 100;
  const totalPairs = product.sizes.reduce((sum, s) => sum + s.units, 0);
  const lowSizes = product.sizes.filter((s) => s.units <= LOW_STOCK_THRESHOLD);
  const topSize = product.sizes.reduce((a, b) => (b.units > a.units ? b : a));

  return (
    <div>
      <div role="tablist" aria-label="Choose product" className="flex flex-wrap gap-1">
        {products.map((p) => {
          const selected = p.id === productId;
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="size-chart-panel"
              onClick={() => setProductId(p.id)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-semibold transition-[background-color,color,scale] active:scale-96",
                selected ? "bg-forest-900 text-white" : "bg-mint-50 text-ink-soft ring-1 ring-line hover:bg-mint-100",
              )}
            >
              {p.name}
            </button>
          );
        })}
      </div>

      <div id="size-chart-panel" role="tabpanel" className="mt-4">
        <ul
          className="relative flex items-end gap-1 border-b border-line sm:gap-2"
          style={{ height: BAR_AREA_HEIGHT + 22 }}
          aria-label={`Units in stock by UK size for ${product.name}`}
        >
          {/* Reorder level */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-warning/60"
            style={{ bottom: `${(thresholdPct / 100) * BAR_AREA_HEIGHT}px` }}
          />

          {product.sizes.map((s) => {
            const low = s.units <= LOW_STOCK_THRESHOLD;
            return (
              <li
                key={s.size}
                className="group relative flex h-full flex-1 flex-col items-center justify-end"
              >
                <span className="sr-only">{`UK ${s.size}: ${s.units} pairs${low ? ", low stock" : ""}`}</span>
                <span
                  className={cn(
                    "mb-1 flex items-center gap-0.5 text-xs font-semibold tabular-nums",
                    low ? "text-warning" : "text-ink-soft",
                  )}
                  aria-hidden="true"
                >
                  {low && <TriangleAlert className="size-3" />}
                  {s.units}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "w-full max-w-10 rounded-t-sm transition-[height,filter] duration-500 group-hover:brightness-110",
                    low ? "bg-warning" : "bg-chart",
                  )}
                  style={{ height: `${(s.units / max) * BAR_AREA_HEIGHT}px` }}
                />
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex gap-1 sm:gap-2" aria-hidden="true">
          {product.sizes.map((s) => (
            <span key={s.size} className="flex-1 text-center text-xs font-medium text-muted">
              {s.size}
            </span>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          <span>UK size · pairs in stock</span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm bg-chart" aria-hidden="true" /> Healthy
          </span>
          <span className="flex items-center gap-1">
            <TriangleAlert className="size-3 text-warning" aria-hidden="true" /> Low (≤ {LOW_STOCK_THRESHOLD})
          </span>
          <span className="flex items-center gap-1">
            <span className="w-4 border-t border-dashed border-warning" aria-hidden="true" /> Reorder level
          </span>
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-4">
          <div>
            <dt className="text-xs text-muted">Total in stock</dt>
            <dd className="mt-0.5 text-base font-bold text-ink tabular-nums">{totalPairs} pairs</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Deepest size</dt>
            <dd className="mt-0.5 text-base font-bold text-ink">UK {topSize.size}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Sizes running low</dt>
            <dd className={cn("mt-0.5 text-base font-bold", lowSizes.length ? "text-warning" : "text-ink")}>
              {lowSizes.length ? lowSizes.map((s) => s.size).join(", ") : "None"}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
