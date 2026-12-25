"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { directPurchaseAction } from "@/app/actions/purchasing";
import { Notice, SelectInput, TextInput, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { paiseToInput } from "@/lib/inventory/constants";
import { PAYMENT_METHODS, addDays, supplyTypeFor } from "@/lib/purchases/constants";
import { SubmitButton, useSubmit } from "./controls";
import { LineEditor, entryLines, pricedLines, type Entry } from "./LineEditor";
import type { SupplierOption } from "./OrderForm";
import { PricingFields, previewTotals, pricingFrom, type Pricing } from "./PricingFields";
import { TotalsList } from "./shared";

export function DirectForm({ slug, suppliers, branches, shopGstin, today, initialSupplier, initialBranch }: { slug: string; suppliers: SupplierOption[]; branches: { id: string; name: string }[]; shopGstin: string; today: string; initialSupplier?: string; initialBranch?: string | null }) {
  const router = useRouter();
  const supplyFor = (id: string) => supplyTypeFor(shopGstin, suppliers.find((s) => s.id === id)?.gstin ?? "");
  const [head, setHead] = useState({
    supplierId: suppliers.some((s) => s.id === initialSupplier) ? initialSupplier! : "",
    branchId: initialBranch ?? branches[0]?.id ?? "",
    supplierInvoiceNo: "",
    invoiceDate: today,
    dueDate: "",
    deliveryRef: "",
    notes: "",
    paidNow: "",
    method: "cash",
    reference: "",
  });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [pricing, setPricing] = useState<Pricing>(() => pricingFrom({ supplyType: supplyFor(head.supplierId) }));
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/purchases/invoices/${r.id}`));
  const field = (k: keyof typeof head) => ({ value: head[k], onChange: (e: { target: { value: string } }) => setHead((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });
  const totals = previewTotals(pricedLines(entries), pricing).totals;
  const terms = suppliers.find((s) => s.id === head.supplierId)?.paymentTermDays ?? 0;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((requestKey) => directPurchaseAction(slug, { requestKey, ...head, ...pricing, chargesGstRate: Number(pricing.chargesGstRate), lines: entryLines(entries, true) }));
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 gap-5">
      <div className="card grid gap-4 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
        <SelectInput
          label="Supplier"
          options={[{ value: "", label: "Choose a supplier" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]}
          value={head.supplierId}
          onChange={(e) => {
            const supplierId = e.target.value;
            setHead((p) => ({ ...p, supplierId }));
            setPricing((p) => ({ ...p, supplyType: supplyFor(supplierId) }));
          }}
          error={result?.fieldErrors?.supplierId}
        />
        <SelectInput label="Branch receiving the goods" options={branches.map((b) => ({ value: b.id, label: b.name }))} {...field("branchId")} />
        <TextInput label="Supplier invoice number" maxLength={60} {...field("supplierInvoiceNo")} />
        <TextInput label="Invoice date" type="date" max={today} {...field("invoiceDate")} />
        <TextInput label="Payment due" type="date" min={head.invoiceDate} hint={head.dueDate || !head.invoiceDate ? undefined : `Empty: ${addDays(head.invoiceDate, terms).split("-").reverse().join("-")}, from payment terms`} {...field("dueDate")} />
        <TextInput label="Delivery challan or reference" maxLength={60} {...field("deliveryRef")} />
      </div>

      <div className="card p-4 sm:p-6">
        <LineEditor slug={slug} branchId={head.branchId} costs entries={entries} onChange={setEntries} />
        {result?.fieldErrors?.lines && <p className="mt-3 text-sm font-medium text-critical">{result.fieldErrors.lines}</p>}
      </div>

      <div className="card grid gap-6 p-5 sm:p-6 lg:grid-cols-2">
        <PricingFields value={pricing} onChange={setPricing} errors={result?.fieldErrors} />
        <TotalsList totals={totals} />
      </div>

      <fieldset className="card grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
        <legend className="sr-only">Payment made now</legend>
        <div>
          <TextInput label="Paid now ₹" inputMode="decimal" hint="Leave empty for a credit purchase." {...field("paidNow")} />
          {totals.totalPaise > 0 && (
            <button type="button" onClick={() => setHead((p) => ({ ...p, paidNow: paiseToInput(totals.totalPaise) }))} className="mt-1 text-sm font-semibold text-forest-800 hover:underline">
              Paid in full
            </button>
          )}
        </div>
        <SelectInput label="Paid by" options={PAYMENT_METHODS} {...field("method")} />
        <TextInput label="Payment reference" maxLength={60} {...field("reference")} />
      </fieldset>

      {result && !result.ok && <Notice result={result} />}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending} disabled={totals.quantity === 0}>
          Record purchase and add stock
        </SubmitButton>
        <Link href={`/w/${slug}/purchases`} className={cn(secondarySmall, "h-11")}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
