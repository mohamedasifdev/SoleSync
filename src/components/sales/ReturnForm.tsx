"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createReturnAction } from "@/app/actions/sales";
import { ScanBar } from "@/components/scanner/ScanBar";
import { SubmitButton, useSubmit } from "@/components/purchases/controls";
import { Notice, SelectInput, TextInput, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { PAY_METHODS } from "@/lib/sales/constants";
import { ReturnLines, chosenLines, linesReady, returnTotal, scanReturn, type ReturnRows, type SoldLine } from "./ReturnLines";

export function ReturnForm({ slug, saleId, branchId, lines, defaultMethod }: { slug: string; saleId: string; branchId: string; lines: SoldLine[]; defaultMethod: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<ReturnRows>({});
  const [method, setMethod] = useState(defaultMethod);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/returns/${r.id}`));
  const refund = returnTotal(lines, rows);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((requestKey) => createReturnAction(slug, { requestKey, saleId, branchId, lines: chosenLines(rows), refund: { method, reference }, notes }));
  };
  return (
    <>
      <ScanBar
        slug={slug}
        branchId={branchId}
        workflow="return"
        enabled={!pending}
        hint="Scan each pair that came back. It is checked against this bill."
        onItem={(i) => {
          const r = scanReturn(i, lines, rows);
          setRows(r.rows);
          return r;
        }}
        className="mt-6"
      />
      <form onSubmit={onSubmit} noValidate className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <section className="card overflow-hidden" aria-label="Goods coming back">
          <ReturnLines lines={lines} rows={rows} onChange={setRows} />
        </section>
        <section className="card grid grid-cols-1 gap-4 p-5 sm:p-6" aria-label="Refund">
          <p className="flex items-baseline justify-between gap-3">
            <span className="font-bold text-ink">Refund</span>
            <span className="text-2xl font-bold text-ink tabular-nums" role="status">
              {formatPaise(refund)}
            </span>
          </p>
          <p className="text-sm text-muted">What the customer paid for these pairs, after discounts.</p>
          <SelectInput label="Refund by" options={PAY_METHODS} value={method} onChange={(e) => setMethod(e.target.value)} />
          {method !== "cash" && <TextInput label="Reference (optional)" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} />}
          <TextInput label="Note (optional)" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
          {result && !result.ok && <Notice result={result} />}
          <SubmitButton pending={pending} disabled={!linesReady(rows)} className="h-12 text-base">
            Save return
          </SubmitButton>
          <Link href={`/w/${slug}/sales/${saleId}`} className={cn(secondarySmall, "h-11")}>
            Back to bill
          </Link>
        </section>
      </form>
    </>
  );
}
