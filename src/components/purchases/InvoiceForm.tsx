"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createInvoiceAction } from "@/app/actions/purchasing";
import { Notice, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { GST_RATES, paiseToInput, rupeesToPaise } from "@/lib/inventory/constants";
import { formatDate, supplyTypeFor } from "@/lib/purchases/constants";
import { percentToBp } from "@/lib/purchases/money";
import { SubmitButton, useSubmit } from "./controls";
import { PricingFields, previewTotals, pricingFrom, type Pricing } from "./PricingFields";
import { TotalsList } from "./shared";

export type BillableReceipt = {
  id: string;
  number: string;
  branchName: string;
  receivedDate: string;
  orderNumber: string;
  lines: { variantId: string; productName: string; articleNumber: string; colour: string; size: string; quantity: number; unitCostPaise: number; discountBp: number; gstRate: number }[];
};
type Priced = { unitCost: string; discount: string; gstRate: number };

export function InvoiceForm({
  slug,
  supplier,
  receipts,
  initialReceipt,
  shopGstin,
  today,
  initialPricing,
}: {
  slug: string;
  supplier: { id: string; name: string; gstin: string };
  receipts: BillableReceipt[];
  initialReceipt?: string;
  shopGstin: string;
  today: string;
  initialPricing?: Parameters<typeof pricingFrom>[0];
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string[]>(() => (initialReceipt && receipts.some((r) => r.id === initialReceipt) ? [initialReceipt] : receipts.length === 1 ? [receipts[0].id] : []));
  const [head, setHead] = useState({ supplierInvoiceNo: "", invoiceDate: today, dueDate: "", notes: "" });
  const [pricing, setPricing] = useState<Pricing>(() => pricingFrom(initialPricing ?? { supplyType: supplyTypeFor(shopGstin, supplier.gstin) }));
  const [edits, setEdits] = useState<Record<string, Priced>>({});
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/purchases/invoices/${r.id}`));

  const selected = receipts.filter((r) => chosen.includes(r.id));
  const branch = selected[0]?.branchName;
  const lines = selected.flatMap((r) =>
    r.lines.map((l) => {
      const key = `${r.id}:${l.variantId}`;
      const price = edits[key] ?? { unitCost: paiseToInput(l.unitCostPaise), discount: l.discountBp ? String(l.discountBp / 100) : "", gstRate: l.gstRate };
      return { ...l, key, receiptId: r.id, receiptNumber: r.number, price };
    }),
  );
  const totals = previewTotals(
    lines.map((l) => ({ quantity: l.quantity, unitCostPaise: rupeesToPaise(l.price.unitCost) ?? 0, discountBp: percentToBp(l.price.discount) ?? 0, gstRate: l.price.gstRate })),
    pricing,
  ).totals;
  const edit = (key: string, price: Priced, change: Partial<Priced>) => setEdits((p) => ({ ...p, [key]: { ...price, ...change } }));
  const field = (k: keyof typeof head) => ({ value: head[k], onChange: (e: { target: { value: string } }) => setHead((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((requestKey) =>
      createInvoiceAction(slug, {
        requestKey,
        supplierId: supplier.id,
        receiptIds: chosen,
        ...head,
        ...pricing,
        chargesGstRate: Number(pricing.chargesGstRate),
        lines: lines.map((l) => ({ receiptId: l.receiptId, variantId: l.variantId, ...l.price })),
      }),
    );
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 gap-5">
      <fieldset className="card p-5 sm:p-6">
        <legend className="sr-only">Goods receipts on this invoice</legend>
        <p className="font-bold text-ink">Goods receipts on this invoice</p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {receipts.map((r) => {
            const on = chosen.includes(r.id);
            const blocked = !on && Boolean(branch) && r.branchName !== branch;
            return (
              <li key={r.id}>
                <label className={cn("flex cursor-pointer items-start gap-3 rounded-2xl p-3 ring-1", on ? "bg-mint-50 ring-mint-500" : "ring-line", blocked && "cursor-not-allowed opacity-50")}>
                  <input type="checkbox" checked={on} disabled={blocked} onChange={(e) => setChosen((p) => (e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)))} className="mt-1 size-4 accent-forest-800" />
                  <span className="text-sm">
                    <span className="block font-semibold text-ink">
                      {r.number}
                      {r.orderNumber && ` for ${r.orderNumber}`}
                    </span>
                    <span className="text-muted">
                      {formatDate(r.receivedDate)}, {r.branchName}, {r.lines.reduce((s, l) => s + l.quantity, 0)} pairs
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <div className="card grid gap-4 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
        <TextInput label="Supplier invoice number" maxLength={60} {...field("supplierInvoiceNo")} />
        <TextInput label="Invoice date" type="date" max={today} {...field("invoiceDate")} />
        <TextInput label="Payment due" type="date" min={head.invoiceDate} hint="Empty: from payment terms." {...field("dueDate")} />
        <TextInput label="Notes" maxLength={1000} {...field("notes")} />
      </div>

      {lines.length > 0 && (
        <div className="card overflow-hidden">
          <p className="px-5 py-3 text-sm text-muted sm:px-6">Check each cost against the supplier&apos;s bill. Quantities are what was accepted.</p>
          <ul className="divide-y divide-line border-t border-line">
            {lines.map((l) => {
              const name = `${l.articleNumber} ${l.colour} size ${l.size}`;
              return (
                <li key={l.key} className="grid grid-cols-3 items-end gap-x-3 gap-y-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_6rem_6rem] sm:px-6">
                  <p className="col-span-3 text-sm sm:col-span-1 sm:self-center">
                    <span className="font-semibold text-ink">{l.productName}</span>
                    <span className="block text-xs text-muted">
                      {l.articleNumber}, {l.colour}, size {l.size}: {l.quantity} {l.quantity === 1 ? "pair" : "pairs"} on {l.receiptNumber}
                    </span>
                  </p>
                  <label className="text-xs font-semibold text-ink">
                    Cost ₹
                    <input aria-label={`Cost per pair, ${name}`} inputMode="decimal" value={l.price.unitCost} onChange={(e) => edit(l.key, l.price, { unitCost: e.target.value })} className={cn(inputClass, "mt-1 h-10 tabular-nums")} />
                  </label>
                  <label className="text-xs font-semibold text-ink">
                    Disc. %
                    <input aria-label={`Discount percent, ${name}`} inputMode="decimal" value={l.price.discount} placeholder="0" onChange={(e) => edit(l.key, l.price, { discount: e.target.value })} className={cn(inputClass, "mt-1 h-10 tabular-nums")} />
                  </label>
                  <label className="text-xs font-semibold text-ink">
                    GST
                    <select aria-label={`GST rate, ${name}`} value={l.price.gstRate} onChange={(e) => edit(l.key, l.price, { gstRate: Number(e.target.value) })} className={cn(inputClass, "mt-1 h-10")}>
                      {GST_RATES.map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="card grid gap-6 p-5 sm:p-6 lg:grid-cols-2">
        <PricingFields value={pricing} onChange={setPricing} errors={result?.fieldErrors} />
        <TotalsList totals={totals} />
      </div>

      {result && !result.ok && <Notice result={result} />}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending} disabled={lines.length === 0}>
          Record invoice
        </SubmitButton>
        <Link href={`/w/${slug}/purchases/invoices`} className={cn(secondarySmall, "h-11")}>
          Cancel
        </Link>
        <p className="text-sm text-muted">Stock does not change: it was added when the goods were received.</p>
      </div>
    </form>
  );
}
