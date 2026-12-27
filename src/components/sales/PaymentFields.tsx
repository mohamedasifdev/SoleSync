"use client";

import { Plus, X } from "lucide-react";
import { useId } from "react";
import { inputClass, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { formatPaise, paiseToInput, rupeesToPaise } from "@/lib/inventory/constants";
import { PAY_METHODS, payLabel, type PayMethod } from "@/lib/sales/constants";
import { cashSuggestions } from "@/lib/sales/pricing";

export type PaymentRow = { method: PayMethod; amount: string; received: string; reference: string };
export type PaymentDraft = { split: boolean; rows: PaymentRow[]; confirmed: boolean };
const row = (method: PayMethod, amount = ""): PaymentRow => ({ method, amount, received: "", reference: "" });
export const newPayment = (): PaymentDraft => ({ split: false, rows: [row("cash")], confirmed: false });

/** Works out what a payment draft comes to against the amount due, and what stops it being accepted. */
export function readPayment(d: PaymentDraft, duePaise: number) {
  const rows = d.split ? d.rows : [{ ...d.rows[0], amount: paiseToInput(duePaise) }];
  const amounts = rows.map((r) => rupeesToPaise(r.amount || "0"));
  const paid = amounts.reduce<number>((s, a) => s + (a ?? 0), 0);
  let change = 0;
  let problem = "";
  rows.forEach((r, i) => {
    const amount = amounts[i];
    if (amount === null) problem ||= "Enter amounts in rupees, like 500 or 499.50.";
    if (r.method !== "cash" || !r.received || amount === null) return;
    const received = rupeesToPaise(r.received);
    if (received === null) problem ||= "Enter the cash received in rupees.";
    else if (received < amount) problem ||= `Cash is ${formatPaise(amount - received)} short.`;
    else change += received - amount;
  });
  if (paid < duePaise) problem ||= `${formatPaise(duePaise - paid)} still to be paid.`;
  if (paid > duePaise) problem ||= `${formatPaise(paid - duePaise)} more than the amount due.`;
  const outside = rows.filter((r, i) => r.method !== "cash" && (amounts[i] ?? 0) > 0);
  const outsidePaise = rows.reduce((s, r, i) => s + (r.method !== "cash" ? (amounts[i] ?? 0) : 0), 0);
  if (outside.length && !d.confirmed) problem ||= "Tick the box once the payment has arrived.";
  return { problem, change, outside: outside.map((r) => r.method), outsidePaise, payload: rows.filter((_, i) => (amounts[i] ?? 0) > 0).map((r) => ({ method: r.method, amount: r.amount, received: r.method === "cash" ? r.received : "", reference: r.method === "cash" ? "" : r.reference })) };
}

/** How the customer pays: one method, or split over several. */
export function PaymentFields({ duePaise, value, onChange, methods }: { duePaise: number; value: PaymentDraft; onChange: (d: PaymentDraft) => void; /** Only these may be used, such as offline. */ methods?: PayMethod[] }) {
  const choices = PAY_METHODS.filter((m) => !methods || methods.includes(m.value));
  const id = useId();
  const { change, outside, outsidePaise } = readPayment(value, duePaise);
  const set = (i: number, part: Partial<PaymentRow>) => onChange({ ...value, confirmed: part.method || part.amount !== undefined ? false : value.confirmed, rows: value.rows.map((r, j) => (j === i ? { ...r, ...part } : r)) });
  const used = value.rows.reduce((s, r) => s + (rupeesToPaise(r.amount || "0") ?? 0), 0);

  return (
    <div className="grid grid-cols-1 gap-5">
      {value.split ? (
        <div className="grid grid-cols-1 gap-3">
          {value.rows.map((r, i) => (
            <fieldset key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-end gap-2 rounded-2xl bg-mint-50/70 p-3">
              <legend className="sr-only">Payment {i + 1}</legend>
              <label className="text-sm font-semibold text-ink">
                Method
                <select value={r.method} onChange={(e) => set(i, { method: e.target.value as PayMethod })} className={cn(inputClass, "mt-1")}>
                  {choices.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-semibold text-ink">
                Amount ₹
                <input inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} className={cn(inputClass, "mt-1 tabular-nums")} />
              </label>
              <button type="button" disabled={value.rows.length <= 2} onClick={() => onChange({ ...value, confirmed: false, rows: value.rows.filter((_, j) => j !== i) })} aria-label={`Remove payment ${i + 1}`} className="inline-flex size-11 items-center justify-center rounded-xl text-muted hover:bg-white hover:text-ink disabled:opacity-30">
                <X className="size-4" aria-hidden="true" />
              </button>
              <label className="col-span-3 text-sm text-ink-soft">
                {r.method === "cash" ? "Cash received ₹ (for change)" : "Reference (optional)"}
                <input
                  inputMode={r.method === "cash" ? "decimal" : undefined}
                  maxLength={60}
                  value={r.method === "cash" ? r.received : r.reference}
                  onChange={(e) => set(i, r.method === "cash" ? { received: e.target.value } : { reference: e.target.value })}
                  className={cn(inputClass, "mt-1")}
                />
              </label>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={value.rows.length >= 6} onClick={() => onChange({ ...value, confirmed: false, rows: [...value.rows, row(choices[1]?.value ?? "cash", used < duePaise ? paiseToInput(duePaise - used) : "")] })} className={secondarySmall}>
              <Plus className="size-4" aria-hidden="true" />
              Add a method
            </button>
            <button type="button" onClick={() => onChange(newPayment())} className={secondarySmall}>
              Use one method
            </button>
          </div>
        </div>
      ) : (
        <>
          <fieldset>
            <legend className="text-sm font-semibold text-ink">Paid by</legend>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {choices.map((m) => (
                <label
                  key={m.value}
                  className={cn(
                    "flex h-12 cursor-pointer items-center justify-center rounded-xl px-2 text-center text-sm font-semibold ring-1 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-mint-500",
                    value.rows[0].method === m.value ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink ring-line hover:bg-mint-50",
                  )}
                >
                  <input type="radio" name={`${id}-method`} className="sr-only" checked={value.rows[0].method === m.value} onChange={() => set(0, { method: m.value })} />
                  {m.label}
                </label>
              ))}
            </div>
          </fieldset>
          {value.rows[0].method === "cash" ? (
            <div>
              <label className="text-sm font-semibold text-ink">
                Cash received ₹
                <input data-autofocus="" inputMode="decimal" value={value.rows[0].received} placeholder={paiseToInput(duePaise)} onChange={(e) => set(0, { received: e.target.value })} className={cn(inputClass, "mt-1.5 h-12 text-lg font-semibold tabular-nums")} />
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                {cashSuggestions(duePaise).map((n, i) => (
                  <button key={n} type="button" onClick={() => set(0, { received: paiseToInput(n) })} className={cn(secondarySmall, "h-10 tabular-nums")}>
                    {i === 0 ? "Exact" : formatPaise(n)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <label className="text-sm font-semibold text-ink">
              Reference (optional)
              <input data-autofocus="" maxLength={60} value={value.rows[0].reference} onChange={(e) => set(0, { reference: e.target.value })} className={cn(inputClass, "mt-1.5")} />
            </label>
          )}
          {choices.length > 1 && (
            <button type="button" onClick={() => onChange({ split: true, confirmed: false, rows: [row("cash"), row(choices[1].value)] })} className="justify-self-start text-sm font-semibold text-forest-800 underline-offset-2 hover:underline">
              Split between methods
            </button>
          )}
        </>
      )}

      {change > 0 && (
        <p className="flex items-baseline justify-between rounded-2xl bg-mint-100 px-4 py-3 text-forest-900" role="status">
          <span className="font-semibold">Change to give</span>
          <span className="text-2xl font-bold tabular-nums">{formatPaise(change)}</span>
        </p>
      )}
      {outside.length > 0 && (
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl p-4 text-sm ring-1 ring-line has-checked:bg-mint-50 has-checked:ring-mint-300">
          <input type="checkbox" checked={value.confirmed} onChange={(e) => onChange({ ...value, confirmed: e.target.checked })} className="mt-0.5 size-5 shrink-0 accent-forest-900" />
          <span>
            <span className="font-semibold text-ink">
              {formatPaise(outsidePaise)} by {[...new Set(outside.map(payLabel))].join(" and ")} has arrived
            </span>
            <span className="block text-muted">Check your phone or card machine first. SoleSync records this as confirmed by you; it does not check with the bank.</span>
          </span>
        </label>
      )}
    </div>
  );
}
