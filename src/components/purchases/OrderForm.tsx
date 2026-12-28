"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { saveOrderAction } from "@/app/actions/purchasing";
import { FieldShell, Notice, SelectInput, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { supplyTypeFor } from "@/lib/purchases/constants";
import type { PickProduct } from "@/lib/purchases/queries";
import { SubmitButton, useSubmit } from "./controls";
import { LineEditor, entryLines, newEntry, pricedLines, type Entry } from "./LineEditor";
import { PricingFields, previewTotals, pricingFrom, type Pricing } from "./PricingFields";
import { TotalsList } from "./shared";

export type SupplierOption = { id: string; name: string; gstin: string; paymentTermDays: number };

export type OrderDraft = {
  id: string;
  number: string;
  revision: number;
  supplierId: string;
  branchId: string;
  orderDate: string;
  expectedDate: string;
  notes: string;
  terms: string;
  entries: Entry[];
  pricing: Parameters<typeof pricingFrom>[0];
};

export function OrderForm({
  slug,
  costs,
  suppliers,
  branches,
  shopGstin,
  today,
  initialSupplier,
  initialBranch,
  initialEntries,
  draft,
}: {
  slug: string;
  costs: boolean;
  suppliers: SupplierOption[];
  branches: { id: string; name: string }[];
  shopGstin: string;
  today: string;
  initialSupplier?: string;
  initialBranch?: string | null;
  /** Suggested sizes and pairs, to be checked before saving. */
  initialEntries?: { product: PickProduct; qty: Record<string, string> }[];
  draft?: OrderDraft;
}) {
  const router = useRouter();
  const supplyFor = (id: string) => supplyTypeFor(shopGstin, suppliers.find((s) => s.id === id)?.gstin ?? "");
  const [head, setHead] = useState({
    supplierId: draft?.supplierId ?? (suppliers.some((s) => s.id === initialSupplier) ? initialSupplier! : ""),
    branchId: draft?.branchId ?? initialBranch ?? branches[0]?.id ?? "",
    orderDate: draft?.orderDate ?? today,
    expectedDate: draft?.expectedDate ?? "",
    notes: draft?.notes ?? "",
    terms: draft?.terms ?? "",
  });
  const [entries, setEntries] = useState<Entry[]>(draft?.entries ?? initialEntries?.map((e) => ({ ...newEntry(e.product), qty: e.qty })) ?? []);
  const [pricing, setPricing] = useState<Pricing>(() => pricingFrom(draft?.pricing ?? { supplyType: supplyFor(head.supplierId) }));
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/purchases/orders/${r.id}`));
  const field = (k: keyof typeof head) => ({ value: head[k], onChange: (e: { target: { value: string } }) => setHead((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });
  const pairs = entryLines(entries, costs).reduce((s, l) => s + l.quantity, 0);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((requestKey) =>
      saveOrderAction(slug, {
        requestKey,
        orderId: draft?.id ?? "",
        revision: draft?.revision ?? 0,
        ...head,
        ...pricing,
        chargesGstRate: Number(pricing.chargesGstRate),
        lines: entryLines(entries, costs),
      }),
    );
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 gap-5">
      <div className="card grid gap-4 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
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
        <SelectInput label="Deliver to" options={branches.map((b) => ({ value: b.id, label: b.name }))} {...field("branchId")} />
        <TextInput label="Order date" type="date" {...field("orderDate")} />
        <TextInput label="Expected delivery" type="date" min={head.orderDate} {...field("expectedDate")} />
      </div>

      <div className="card p-4 sm:p-6">
        <LineEditor slug={slug} branchId={head.branchId} costs={costs} entries={entries} onChange={setEntries} />
        {result?.fieldErrors?.lines && <p className="mt-3 text-sm font-medium text-critical">{result.fieldErrors.lines}</p>}
      </div>

      <div className={cn("card grid gap-6 p-5 sm:p-6", costs && "lg:grid-cols-2")}>
        <div className="grid content-start gap-4">
          {costs && <PricingFields value={pricing} onChange={setPricing} errors={result?.fieldErrors} />}
          {(["notes", "terms"] as const).map((k) => (
            <FieldShell key={k} label={k === "notes" ? "Notes" : "Terms for the supplier"}>
              {(id) => <textarea id={id} rows={2} maxLength={k === "notes" ? 1000 : 2000} className={cn(inputClass, "h-auto py-2.5")} value={head[k]} onChange={(e) => setHead((p) => ({ ...p, [k]: e.target.value }))} />}
            </FieldShell>
          ))}
        </div>
        {costs && <TotalsList totals={previewTotals(pricedLines(entries), pricing).totals} />}
        {!costs && <p className="text-sm text-muted">The shop owner reviews prices and confirms the order.</p>}
      </div>

      {result && !result.ok && <Notice result={result} />}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending} disabled={pairs === 0}>
          Save draft
        </SubmitButton>
        <Link href={draft ? `/w/${slug}/purchases/orders/${draft.id}` : `/w/${slug}/purchases/orders`} className={cn(secondarySmall, "h-11")}>
          Cancel
        </Link>
        <p className="text-sm text-muted">A draft changes nothing. Stock is added only when goods are received.</p>
      </div>
    </form>
  );
}
