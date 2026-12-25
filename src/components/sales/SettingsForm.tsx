"use client";

import { useState, type FormEvent } from "react";
import { saveBillingSettingsAction, type SaleResult } from "@/app/actions/sales";
import { SubmitButton } from "@/components/purchases/controls";
import { Notice, TextInput } from "@/components/workspace/ui";
import type { BillingSettings } from "@/lib/sales/constants";

export function SettingsForm({ slug, initial, chargesGst }: { slug: string; initial: BillingSettings; chargesGst: boolean }) {
  const [s, setS] = useState({ ...initial, managerDiscountBp: String(initial.managerDiscountBp / 100), staffDiscountBp: String(initial.staffDiscountBp / 100) });
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SaleResult | null>(null);
  const set = (part: Partial<typeof s>) => {
    setResult(null);
    setS((p) => ({ ...p, ...part }));
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      setResult(await saveBillingSettingsAction(slug, s));
    } catch {
      setResult({ ok: false, message: "We couldn't reach the server. Try again." });
    }
    setPending(false);
  };
  const check = (key: "roundOff" | "managerPriceChange" | "staffReturns", label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3 py-3">
      <input type="checkbox" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} className="mt-0.5 size-5 shrink-0 accent-forest-900" />
      <span className="text-sm">
        <span className="font-semibold text-ink">{label}</span>
        <span className="block text-muted">{hint}</span>
      </span>
    </label>
  );
  return (
    <form onSubmit={save} noValidate className="mt-5 grid max-w-2xl grid-cols-1 gap-5">
      <section className="card p-5 sm:p-6" aria-labelledby="price-title">
        <h2 id="price-title" className="text-base font-bold text-ink">
          Prices and tax
        </h2>
        {chargesGst ? (
          <fieldset className="mt-3 grid gap-2">
            <legend className="text-sm font-semibold text-ink">Your selling prices</legend>
            {(
              [
                ["inclusive", "Include GST", "A pair priced at ₹1,000 costs the customer ₹1,000."],
                ["exclusive", "Do not include GST", "GST is added at billing. The final price must still not go above the MRP, which always includes GST."],
              ] as const
            ).map(([value, label, hint]) => (
              <label key={value} className="flex cursor-pointer items-start gap-3 rounded-2xl p-3 ring-1 ring-line has-checked:bg-mint-50 has-checked:ring-mint-300">
                <input type="radio" name="taxMode" checked={s.taxMode === value} onChange={() => set({ taxMode: value })} className="mt-0.5 size-5 shrink-0 accent-forest-900" />
                <span className="text-sm">
                  <span className="font-semibold text-ink">{label}</span>
                  <span className="block text-muted">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="mt-2 text-sm text-ink-soft">Bills carry no GST, because the shop is not saved as a regular GST-registered business with a GSTIN.</p>
        )}
        {check("roundOff", "Round bills to the nearest rupee", "The difference is shown on the bill as round off.")}
      </section>
      <section className="card p-5 sm:p-6" aria-labelledby="limit-title">
        <h2 id="limit-title" className="text-base font-bold text-ink">
          Discounts and price changes
        </h2>
        <p className="mt-1 text-sm text-muted">The most each role can take off the selling price of any pair, however the discount is given. You have no limit. Above their limit, people send the bill for approval.</p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput label="Branch managers, up to %" inputMode="decimal" value={s.managerDiscountBp} onChange={(e) => set({ managerDiscountBp: e.target.value })} error={result?.fieldErrors?.managerDiscountBp} />
          <TextInput label="Cashiers and staff, up to %" inputMode="decimal" value={s.staffDiscountBp} onChange={(e) => set({ staffDiscountBp: e.target.value })} error={result?.fieldErrors?.staffDiscountBp} />
        </div>
        {check("managerPriceChange", "Managers can change a price while billing", "Within their discount limit and never above the MRP. Cashiers can never change prices.")}
      </section>
      <section className="card p-5 sm:p-6" aria-labelledby="return-title">
        <h2 id="return-title" className="text-base font-bold text-ink">
          Returns
        </h2>
        {check("staffReturns", "Cashiers can take returns and exchanges", "Otherwise only managers and you can. Cancelling a bill always needs a manager or you.")}
      </section>
      {result && <Notice result={result} />}
      <SubmitButton pending={pending} className="justify-self-start">
        Save billing settings
      </SubmitButton>
    </form>
  );
}
