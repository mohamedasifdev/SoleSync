"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createReturnAction } from "@/app/actions/purchasing";
import { Notice, SelectInput, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { PAYMENT_METHODS, RETURN_CONDITIONS } from "@/lib/purchases/constants";
import { returnValue } from "@/lib/purchases/money";
import { SubmitButton, useSubmit } from "./controls";

export type ReturnableLine = {
  variantId: string;
  productName: string;
  articleNumber: string;
  colour: string;
  size: string;
  eligible: number;
  inStock: number;
  /** Null while the receipt has no invoice. */
  billed: { totalPaise: number; quantity: number; returned: number } | null;
};

export function ReturnForm({ slug, receiptId, lines, today, receivedDate, invoiceOutstanding }: { slug: string; receiptId: string; lines: ReturnableLine[]; today: string; receivedDate: string; invoiceOutstanding: number | null }) {
  const router = useRouter();
  const [head, setHead] = useState({ date: today, reason: "", creditNoteRef: "", refundAmount: "", refundMethod: "cash" });
  const [rows, setRows] = useState<Record<string, { quantity: string; condition: string }>>({});
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/purchases/returns/${r.id}`));
  const row = (id: string) => rows[id] ?? { quantity: "", condition: "damaged" };
  const chosen = lines.filter((l) => Number(row(l.variantId).quantity) > 0);
  const limit = (l: ReturnableLine) => Math.min(l.eligible, l.inStock);
  const over = chosen.some((l) => Number(row(l.variantId).quantity) > limit(l));
  const value = chosen.reduce((s, l) => s + (l.billed ? returnValue(l.billed.totalPaise, l.billed.quantity, l.billed.returned, Math.min(Number(row(l.variantId).quantity), l.eligible)) : 0), 0);
  const refundable = Math.max(0, value - Math.max(0, invoiceOutstanding ?? 0));
  const field = (k: keyof typeof head) => ({ value: head[k], onChange: (e: { target: { value: string } }) => setHead((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((requestKey) => createReturnAction(slug, { requestKey, receiptId, ...head, lines: chosen.map((l) => ({ variantId: l.variantId, quantity: Number(row(l.variantId).quantity), condition: row(l.variantId).condition })) }));
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 gap-5">
      <div className="card overflow-hidden">
        <ul className="divide-y divide-line">
          {lines.map((l) => {
            const r = row(l.variantId);
            const name = `${l.articleNumber} ${l.colour} size ${l.size}`;
            const max = limit(l);
            return (
              <li key={l.variantId} className="grid grid-cols-2 items-end gap-x-3 gap-y-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_7rem_12rem] sm:px-6">
                <p className="col-span-2 text-sm sm:col-span-1 sm:self-center">
                  <span className="font-semibold text-ink">{l.productName}</span>
                  <span className="block text-xs text-muted">
                    {l.articleNumber}, {l.colour}, size {l.size}. {l.eligible} can be returned, {l.inStock} in stock.
                  </span>
                </p>
                <label className="text-xs font-semibold text-ink">
                  Return
                  <input
                    inputMode="numeric"
                    aria-label={`Pairs to return, ${name}`}
                    aria-invalid={Number(r.quantity) > max || undefined}
                    disabled={max === 0}
                    value={r.quantity}
                    placeholder="0"
                    onChange={(e) => setRows((p) => ({ ...p, [l.variantId]: { ...r, quantity: e.target.value.replace(/\D/g, "").slice(0, 5) } }))}
                    className={cn(inputClass, "mt-1 tabular-nums disabled:bg-mint-50")}
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Why
                  <select aria-label={`Condition, ${name}`} value={r.condition} onChange={(e) => setRows((p) => ({ ...p, [l.variantId]: { ...r, condition: e.target.value } }))} className={cn(inputClass, "mt-1")}>
                    {RETURN_CONDITIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="card grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
        <TextInput label="Return date" type="date" min={receivedDate} max={today} {...field("date")} />
        <TextInput label="Supplier credit note number" maxLength={60} {...field("creditNoteRef")} />
        <TextInput label="Reason" className="sm:col-span-2" maxLength={300} {...field("reason")} />
        {refundable > 0 && (
          <>
            <TextInput label="Refund received now ₹" inputMode="decimal" hint={`Up to ${formatPaise(refundable)}. The rest stays as credit.`} {...field("refundAmount")} />
            <SelectInput label="Refunded by" options={PAYMENT_METHODS} {...field("refundMethod")} />
          </>
        )}
        <p className="text-sm text-ink-soft sm:col-span-2" role="status">
          {invoiceOutstanding === null
            ? "These goods are not billed yet, so only stock changes. They will be left off the invoice."
            : value > 0
              ? `Return value ${formatPaise(value)}: ${formatPaise(Math.min(value, Math.max(0, invoiceOutstanding)))} comes off the invoice${refundable > 0 ? `, ${formatPaise(refundable)} is credit with the supplier` : ""}.`
              : "Enter quantities to see the value."}
        </p>
      </div>

      {result && !result.ok && <Notice result={result} />}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending} disabled={chosen.length === 0 || over || head.reason.trim().length < 3}>
          Return and remove from stock
        </SubmitButton>
        <Link href={`/w/${slug}/purchases/receipts/${receiptId}`} className={cn(secondarySmall, "h-11")}>
          Cancel
        </Link>
        {over && <p className="text-sm font-semibold text-critical">A quantity is more than can be returned.</p>}
      </div>
    </form>
  );
}
