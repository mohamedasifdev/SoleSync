"use client";

import { useState } from "react";
import { cancelSaleAction } from "@/app/actions/sales";
import { Dialog } from "@/components/inventory/kit";
import { SubmitButton, useSubmit } from "@/components/purchases/controls";
import { Notice, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { CANCEL_CONDITIONS } from "@/lib/sales/constants";

/** Cancelling reverses the money and asks where every pair is, since only pairs that are back can be sold again. */
export function CancelSale({ slug, saleId, number, refund, lines }: { slug: string; saleId: string; number: string; refund: string; lines: { label: string; quantity: number }[] }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [conditions, setConditions] = useState<string[]>(() => lines.map(() => ""));
  const { pending, result, submit, clear } = useSubmit(() => setOpen(false));
  return (
    <>
      <button
        type="button"
        onClick={() => {
          clear();
          setOpen(true);
        }}
        className={cn(secondarySmall, "text-critical")}
      >
        Cancel bill
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Cancel bill ${number}?`}
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={secondarySmall}>
              Keep the bill
            </button>
            <SubmitButton type="button" pending={pending} disabled={reason.trim().length < 3 || conditions.some((c) => !c)} onClick={() => submit((requestKey) => cancelSaleAction(slug, { requestKey, saleId, reason, conditions }))} className="h-10">
              Cancel bill
            </SubmitButton>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4">
          <p className="text-sm text-ink-soft">
            {refund} The bill stays on record, marked as cancelled. This cannot be undone.
          </p>
          <fieldset className="grid gap-3">
            <legend className="mb-2 text-sm font-semibold text-ink">Where are the goods now?</legend>
            {lines.map((l, i) => (
              <label key={i} className="grid grid-cols-1 items-center gap-1.5 text-sm text-ink-soft sm:grid-cols-[minmax(0,1fr)_12rem]">
                <span>
                  {l.quantity} × {l.label}
                </span>
                <select value={conditions[i]} onChange={(e) => setConditions((c) => c.map((x, j) => (j === i ? e.target.value : x)))} className={inputClass}>
                  <option value="">Choose</option>
                  {CANCEL_CONDITIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.value === "resellable" ? "Back, resellable" : c.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>
          <label className="text-sm font-semibold text-ink">
            Reason
            <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} className={cn(inputClass, "mt-1.5 font-normal")} />
          </label>
          {result && !result.ok && <Notice result={result} />}
        </div>
      </Dialog>
    </>
  );
}
