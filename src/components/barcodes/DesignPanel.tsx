"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { SelectInput, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { FIELDS_OF, LABEL_FIELDS, LABEL_SIZES, LABEL_TYPES, fitA4, type LabelDesign, type LabelSheet, type LabelType } from "@/lib/labels/design";

/** A number that can be cleared and retyped without jumping; the value changes only when it reads as a number. */
export function NumberField({ label, unit, value, onChange, step = 1, error, className }: { label: string; unit?: string; value: number; onChange: (n: number) => void; step?: number; error?: string; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="text-xs font-semibold text-ink">
        {label} {unit && <span className="font-normal text-muted">{unit}</span>}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step={step}
        value={draft ?? String(value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-e` : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() && Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => setDraft(null)}
        className={cn(inputClass, "mt-1 h-10 tabular-nums")}
      />
      {error && (
        <p id={`${id}-e`} className="mt-1 text-xs font-medium text-critical">
          {error}
        </p>
      )}
    </div>
  );
}

function Fold({ title, summary, children, open }: { title: string; summary: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group border-t border-line first:border-t-0">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 py-3 focus-visible:outline-2 focus-visible:outline-mint-500 [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-bold text-ink">{title}</span>
        <span className="min-w-0 flex-1 truncate text-end text-sm text-muted">{summary}</span>
        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

/** What is on the label, its size, and the paper it goes on. */
export function DesignPanel({ design: d, sheet: s, onDesign, onSheet, errors }: { design: LabelDesign; sheet: LabelSheet; onDesign: (d: LabelDesign) => void; onSheet: (s: LabelSheet) => void; errors: Record<string, string | undefined> }) {
  const a4 = s.paper === "a4";
  const preset = LABEL_SIZES.findIndex((x) => x.width === d.width && x.height === d.height);
  const [custom, setCustom] = useState(preset < 0);
  const resize = (width: number, height: number) => {
    onDesign({ ...d, width, height });
    if (a4) onSheet({ ...s, ...fitA4({ width, height }, s.gapX, s.gapY) });
  };
  const on = LABEL_FIELDS.filter((f) => d.show[f.value]).length;
  return (
    <div>
      <Fold title="What it shows" summary={`${LABEL_TYPES.find((t) => t.value === d.type)?.label}, ${on} details`}>
        <SelectInput label="Kind of label" options={LABEL_TYPES} value={d.type} onChange={(e) => onDesign({ ...d, type: e.target.value as LabelType, show: FIELDS_OF[e.target.value as LabelType] })} />
        <p className="mt-1.5 text-xs text-muted">{LABEL_TYPES.find((t) => t.value === d.type)?.hint}.</p>
        <fieldset className="mt-3">
          <legend className="text-xs font-semibold text-ink">Details on the label</legend>
          <div className="mt-1 grid grid-cols-2 gap-x-3">
            {LABEL_FIELDS.map((f) => (
              <label key={f.value} className="flex min-h-9 items-center gap-2 text-sm text-ink-soft">
                <input type="checkbox" checked={d.show[f.value]} onChange={(e) => onDesign({ ...d, show: { ...d.show, [f.value]: e.target.checked } })} className="size-4 shrink-0 accent-forest-800" />
                {f.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <NumberField label="Text size" unit="%" step={5} value={d.textSize} onChange={(textSize) => onDesign({ ...d, textSize })} error={errors["design.textSize"]} />
          <NumberField label="Margin inside" unit="mm" step={0.5} value={d.margin} onChange={(margin) => onDesign({ ...d, margin })} error={errors["design.margin"]} />
        </div>
        <TextInput label="Footer (optional)" className="mt-3" maxLength={60} value={d.footer} onChange={(e) => onDesign({ ...d, footer: e.target.value })} error={errors["design.footer"]} placeholder="No exchange without bill" />
      </Fold>

      <Fold title="Label size" summary={`${d.width} × ${d.height} mm`} open>
        <div role="radiogroup" aria-label="Label size in millimetres" className="flex flex-wrap gap-2">
          {LABEL_SIZES.map((x, i) => (
            <button key={i} type="button" role="radio" aria-checked={!custom && preset === i} onClick={() => (setCustom(false), resize(x.width, x.height))} className={cn("h-10 rounded-full px-3.5 text-sm font-semibold ring-1 focus-visible:outline-2 focus-visible:outline-mint-500", !custom && preset === i ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line hover:bg-mint-50")}>
              {x.width} × {x.height}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={custom || preset < 0} onClick={() => setCustom(true)} className={cn("h-10 rounded-full px-3.5 text-sm font-semibold ring-1 focus-visible:outline-2 focus-visible:outline-mint-500", custom || preset < 0 ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line hover:bg-mint-50")}>
            Other
          </button>
        </div>
        {(custom || preset < 0) && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <NumberField label="Width" unit="mm" value={d.width} onChange={(w) => resize(w, d.height)} error={errors["design.width"]} />
            <NumberField label="Height" unit="mm" value={d.height} onChange={(h) => resize(d.width, h)} error={errors["design.height"]} />
          </div>
        )}
      </Fold>

      <Fold title="Paper" summary={a4 ? `A4, ${s.columns} × ${s.rows}` : `Label roll, ${s.dpi} dpi`} open>
        <div role="radiogroup" aria-label="Paper" className="grid grid-cols-2 gap-1 rounded-full bg-mint-50 p-1 ring-1 ring-line">
          {(
            [
              ["thermal", "Label roll"],
              ["a4", "A4 sheet"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={s.paper === v}
              onClick={() => onSheet(v === "a4" ? { ...s, paper: v, ...fitA4(d) } : { ...s, paper: v, columns: 1, rows: 1, gapX: 0, gapY: 0, marginLeft: 0, marginTop: 0 })}
              className={cn("h-9 rounded-full text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mint-500", s.paper === v ? "bg-white text-ink shadow-sm" : "text-ink-soft")}
            >
              {label}
            </button>
          ))}
        </div>
        {a4 ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <NumberField label="Columns" value={s.columns} onChange={(columns) => onSheet({ ...s, columns })} error={errors["sheet.columns"]} />
              <NumberField label="Rows" value={s.rows} onChange={(rows) => onSheet({ ...s, rows })} error={errors["sheet.rows"]} />
              <NumberField label="Gap across" unit="mm" step={0.5} value={s.gapX} onChange={(gapX) => onSheet({ ...s, gapX })} error={errors["sheet.gapX"]} />
              <NumberField label="Gap down" unit="mm" step={0.5} value={s.gapY} onChange={(gapY) => onSheet({ ...s, gapY })} error={errors["sheet.gapY"]} />
              <NumberField label="Left margin" unit="mm" step={0.5} value={s.marginLeft} onChange={(marginLeft) => onSheet({ ...s, marginLeft })} error={errors["sheet.marginLeft"]} />
              <NumberField label="Top margin" unit="mm" step={0.5} value={s.marginTop} onChange={(marginTop) => onSheet({ ...s, marginTop })} error={errors["sheet.marginTop"]} />
            </div>
            <button type="button" className={cn(secondarySmall, "mt-3")} onClick={() => onSheet({ ...s, ...fitA4(d, s.gapX, s.gapY) })}>
              Fit to A4
            </button>
            <p className="mt-2 text-xs text-muted">Copy the numbers from your sticker pack. Print one sheet on plain paper first and hold it over the stickers.</p>
          </>
        ) : (
          <SelectInput
            label="Printer resolution"
            className="mt-3"
            value={String(s.dpi)}
            onChange={(e) => onSheet({ ...s, dpi: e.target.value === "300" ? 300 : 203 })}
            options={[
              { value: "203", label: "203 dpi (most label printers)" },
              { value: "300", label: "300 dpi" },
            ]}
          />
        )}
      </Fold>
    </div>
  );
}
