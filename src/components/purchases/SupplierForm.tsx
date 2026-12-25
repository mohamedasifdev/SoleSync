"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ComponentProps, type FormEvent } from "react";
import { createSupplierAction, updateSupplierAction } from "@/app/actions/purchasing";
import { FieldShell, Notice, SelectInput, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { paiseToInput } from "@/lib/inventory/constants";
import { PAYMENT_TERMS } from "@/lib/purchases/constants";
import type { SupplierView } from "@/lib/purchases/queries";
import { SubmitButton, useSubmit } from "./controls";

function Area({ label, error, ...props }: Omit<ComponentProps<"textarea">, "id"> & { label: string; error?: string }) {
  return (
    <FieldShell label={label} error={error}>
      {(id, describedBy) => <textarea id={id} aria-describedby={describedBy} rows={3} className={cn(inputClass, "h-auto py-2.5")} {...props} />}
    </FieldShell>
  );
}

export function SupplierForm({ slug, supplier }: { slug: string; supplier?: SupplierView }) {
  const router = useRouter();
  const { pending, result, submit, requestKey } = useSubmit((r) => router.push(`/w/${slug}/suppliers/${supplier?.id ?? r.id}`));
  const [v, setV] = useState({
    name: supplier?.name ?? "",
    contactPerson: supplier?.contactPerson ?? "",
    mobile: supplier?.mobile ?? "",
    altMobile: supplier?.altMobile ?? "",
    email: supplier?.email ?? "",
    gstin: supplier?.gstin ?? "",
    pan: supplier?.pan ?? "",
    billingAddress: supplier?.billingAddress ?? "",
    shippingAddress: supplier?.shippingAddress ?? "",
    paymentTermDays: String(supplier?.paymentTermDays ?? 30),
    creditLimit: supplier?.creditLimit ? paiseToInput(supplier.creditLimit) : "",
    openingBalance: "",
    notes: supplier?.notes ?? "",
    status: supplier?.status ?? "active",
  });
  const field = (k: keyof typeof v) => ({
    name: k,
    value: v[k],
    onChange: (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value })),
    error: result?.fieldErrors?.[k],
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((key) => (supplier ? updateSupplierAction(slug, supplier.id, v) : createSupplierAction(slug, { ...v, requestKey: key || requestKey })));
  };
  const section = "card grid gap-4 p-5 sm:grid-cols-2 sm:p-6";

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 max-w-3xl gap-5">
      <fieldset className={section}>
        <legend className="sr-only">Supplier and contact</legend>
        <TextInput label="Supplier or company name" maxLength={120} required className="sm:col-span-2" {...field("name")} />
        <TextInput label="Contact person" maxLength={80} {...field("contactPerson")} />
        <TextInput label="Mobile number" type="tel" inputMode="tel" required {...field("mobile")} />
        <TextInput label="Alternate number" type="tel" inputMode="tel" {...field("altMobile")} />
        <TextInput label="Email" type="email" {...field("email")} />
      </fieldset>

      <fieldset className={section}>
        <legend className="sr-only">Tax and addresses</legend>
        <TextInput label="GSTIN" maxLength={15} autoCapitalize="characters" hint="Leave empty if the supplier is not registered for GST." {...field("gstin")} />
        <TextInput label="PAN (optional)" maxLength={10} autoCapitalize="characters" {...field("pan")} />
        <Area label="Billing address" maxLength={500} {...field("billingAddress")} />
        <Area label="Shipping address" maxLength={500} {...field("shippingAddress")} />
      </fieldset>

      <fieldset className={section}>
        <legend className="sr-only">Payment terms</legend>
        <SelectInput label="Payment terms" options={PAYMENT_TERMS.map((t) => ({ value: String(t.value), label: t.label }))} {...field("paymentTermDays")} />
        <TextInput label="Credit limit in ₹ (optional)" inputMode="decimal" {...field("creditLimit")} />
        {supplier ? (
          <p className="text-sm text-muted sm:col-span-2">
            The opening balance is part of the supplier&apos;s ledger and cannot be edited. To correct it, record a balance adjustment on the supplier page.
          </p>
        ) : (
          <TextInput label="Opening balance in ₹" inputMode="decimal" hint="What you already owe them. Start with − if they hold an advance from you." {...field("openingBalance")} />
        )}
        <SelectInput label="Status" options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]} {...field("status")} />
        <div className="sm:col-span-2">
          <Area label="Notes" maxLength={2000} {...field("notes")} />
        </div>
      </fieldset>

      {result && !result.ok && <Notice result={result} />}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending}>{supplier ? "Save changes" : "Add supplier"}</SubmitButton>
        <Link href={supplier ? `/w/${slug}/suppliers/${supplier.id}` : `/w/${slug}/suppliers`} className={cn(secondarySmall, "h-11")}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
