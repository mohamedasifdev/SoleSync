"use client";

import { useRef } from "react";
import { Swatch } from "@/components/inventory/kit";
import { cn } from "@/lib/cn";
import { CodeCapture } from "./CodeCapture";

/**
 * Manufacturer barcodes by colour and size. A scan goes into the chosen box,
 * or the first empty one, and moves on, so a stack of boxes can be scanned
 * one after another.
 */
export function BarcodeGrid({
  sizes,
  colours,
  cellId,
  values,
  onChange,
  errors,
  enabled = true,
}: {
  sizes: string[];
  colours: { name: string; hex: string }[];
  /** The key of a size and colour, or null where the product has none. */
  cellId: (size: string, colour: string) => string | null;
  values: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
  errors?: Record<string, string | undefined>;
  enabled?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const active = useRef<string | null>(null);
  const order = colours.flatMap((c) => sizes.flatMap((s) => cellId(s, c.name) ?? []));
  const focus = (id: string | undefined) => {
    if (id) box.current?.querySelector<HTMLInputElement>(`[data-cell="${CSS.escape(id)}"]`)?.focus();
  };
  const fill = (code: string) => {
    const focused = document.activeElement?.getAttribute("data-cell");
    const at = focused ?? (active.current && !values[active.current] ? active.current : order.find((id) => !values[id]));
    if (!at) return;
    onChange({ ...values, [at]: code });
    const after = order.slice(order.indexOf(at) + 1);
    const next = after.find((id) => !values[id]);
    active.current = next ?? null;
    focus(next ?? at);
  };
  return (
    <div ref={box}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="me-auto max-w-md text-sm text-muted">Choose the first box, then scan each shoe box in turn. Each scan moves to the next size.</p>
        <CodeCapture onCode={fill} enabled={enabled} className="max-sm:w-full" />
      </div>
      <div className="relative mt-3 overflow-x-auto pb-1">
        <table className="text-sm">
          <caption className="sr-only">Manufacturer barcodes by colour and size</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-white py-1.5 pe-3 text-left text-xs font-medium text-muted">
                Size
              </th>
              {colours.map((c) => (
                <th key={c.name} scope="col" className="px-1 py-1.5 text-left text-xs font-semibold text-ink">
                  <span className="inline-flex items-center gap-1.5">
                    <Swatch hex={c.hex} />
                    {c.name}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sizes.map((s) => (
              <tr key={s}>
                <th scope="row" className="sticky left-0 z-10 bg-white py-1 pe-3 text-left font-semibold whitespace-nowrap text-ink">
                  {s}
                </th>
                {colours.map((c) => {
                  const id = cellId(s, c.name);
                  if (!id) return <td key={c.name} className="px-1 text-center text-muted">–</td>;
                  const error = errors?.[id];
                  return (
                    <td key={c.name} className="px-1 py-1 align-top">
                      <input
                        data-cell={id}
                        value={values[id] ?? ""}
                        maxLength={48}
                        autoComplete="off"
                        spellCheck={false}
                        aria-label={`Barcode, ${c.name}, size ${s}`}
                        aria-invalid={error ? true : undefined}
                        onFocus={() => (active.current = id)}
                        onKeyDown={(e) => {
                          // Enter goes to the next size instead of saving the form.
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          focus(order[order.indexOf(id) + 1]);
                        }}
                        onChange={(e) => onChange({ ...values, [id]: e.target.value })}
                        className={cn("h-10 w-40 rounded-lg bg-white px-2.5 font-mono text-sm text-ink ring-1 focus:ring-2 focus:ring-mint-500 focus:outline-none", error ? "ring-critical" : "ring-line")}
                      />
                      {error && <span className="mt-0.5 block w-40 text-xs text-critical">{error}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
