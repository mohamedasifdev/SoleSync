"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createCustomerAction, updateCustomerAction, type SaleResult } from "@/app/actions/sales";
import { SubmitButton, useSubmit } from "@/components/purchases/controls";
import { Notice, TextInput, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";

const BLANK = { name: "", mobile: "", email: "", address: "", gstin: "", notes: "" };

export function CustomerForm({ slug, customer }: { slug: string; customer?: typeof BLANK & { id: string } }) {
  const router = useRouter();
  const [f, setF] = useState(customer ?? BLANK);
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/customers/${r.id}`));
  const existing = (result as SaleResult | null)?.id;
  const field = (k: keyof typeof BLANK) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });
  const save = (e: FormEvent) => {
    e.preventDefault();
    submit(() => (customer ? updateCustomerAction(slug, customer.id, f) : createCustomerAction(slug, f)));
  };
  return (
    <form onSubmit={save} noValidate className="card mt-6 grid max-w-2xl grid-cols-1 gap-4 p-5 sm:grid-cols-2 sm:p-6">
      <TextInput label="Name" maxLength={80} autoComplete="off" {...field("name")} />
      <TextInput label="Mobile number" inputMode="tel" autoComplete="off" {...field("mobile")} />
      <TextInput label="Email (optional)" type="email" autoComplete="off" {...field("email")} />
      <TextInput label="GSTIN (optional)" hint="Only if they buy for a business." maxLength={15} autoComplete="off" {...field("gstin")} />
      <TextInput label="Address (optional)" className="sm:col-span-2" maxLength={300} autoComplete="off" {...field("address")} />
      <TextInput label="Notes (optional)" className="sm:col-span-2" maxLength={500} {...field("notes")} />
      {result && !result.ok && (
        <div className="sm:col-span-2">
          <Notice result={result} />
          {existing && (
            <Link href={`/w/${slug}/customers/${existing}`} className="mt-2 inline-block text-sm font-semibold text-forest-800 underline underline-offset-2">
              Open the existing customer
            </Link>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <SubmitButton pending={pending}>{customer ? "Save changes" : "Add customer"}</SubmitButton>
        <Link href={`/w/${slug}/customers${customer ? `/${customer.id}` : ""}`} className={cn(secondarySmall, "h-11")}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
