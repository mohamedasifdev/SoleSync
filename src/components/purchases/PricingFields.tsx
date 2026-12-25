"use client";

import { SelectInput, TextInput } from "@/components/workspace/ui";
import { GST_RATES, paiseToInput, rupeesToPaise } from "@/lib/inventory/constants";
import { SUPPLY_TYPES, TAX_MODES, type SupplyType, type TaxMode } from "@/lib/purchases/constants";
import { priceDocument, type PricedLineInput } from "@/lib/purchases/money";

export type Pricing = { taxMode: TaxMode; supplyType: SupplyType; invoiceDiscount: string; charges: string; chargesGstRate: string; roundOff: boolean };

export const pricingFrom = (p?: Partial<{ taxMode: TaxMode; supplyType: SupplyType; invoiceDiscountPaise: number | null; chargesPaise: number | null; chargesGstRate: number; roundOff: boolean }>): Pricing => ({
  taxMode: p?.taxMode ?? "exclusive",
  supplyType: p?.supplyType ?? "intra",
  invoiceDiscount: p?.invoiceDiscountPaise ? paiseToInput(p.invoiceDiscountPaise) : "",
  charges: p?.chargesPaise ? paiseToInput(p.chargesPaise) : "",
  chargesGstRate: String(p?.chargesGstRate ?? 0),
  roundOff: p?.roundOff ?? true,
});

/** The preview uses the same calculation as the server. */
export const previewTotals = (lines: PricedLineInput[], p: Pricing) =>
  priceDocument({
    lines,
    taxMode: p.taxMode,
    supplyType: p.supplyType,
    invoiceDiscountPaise: rupeesToPaise(p.invoiceDiscount) ?? 0,
    chargesPaise: rupeesToPaise(p.charges) ?? 0,
    chargesGstRate: Number(p.chargesGstRate),
    roundOff: p.roundOff,
  });

export function PricingFields({ value, onChange, errors }: { value: Pricing; onChange: (p: Pricing) => void; errors?: Record<string, string | undefined> }) {
  const set = (k: keyof Pricing) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid content-start gap-4 sm:grid-cols-2">
      <SelectInput label="Costs" options={TAX_MODES} value={value.taxMode} onChange={set("taxMode")} />
      <SelectInput label="GST type" options={SUPPLY_TYPES} value={value.supplyType} onChange={set("supplyType")} />
      <TextInput label="Discount on the whole bill ₹" inputMode="decimal" value={value.invoiceDiscount} onChange={set("invoiceDiscount")} error={errors?.invoiceDiscount} />
      <TextInput label="Freight and other charges ₹" inputMode="decimal" value={value.charges} onChange={set("charges")} error={errors?.charges} />
      <SelectInput label="GST on those charges" options={GST_RATES.map((r) => ({ value: String(r), label: `${r}%` }))} value={value.chargesGstRate} onChange={set("chargesGstRate")} />
      <label className="flex items-center gap-2 self-end pb-3 text-sm font-semibold text-ink">
        <input type="checkbox" checked={value.roundOff} onChange={(e) => onChange({ ...value, roundOff: e.target.checked })} className="size-4 accent-forest-800" />
        Round total to the nearest rupee
      </label>
    </div>
  );
}
