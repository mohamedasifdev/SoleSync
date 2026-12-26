"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { addExpenseReceiptAction, createExpenseAction, editExpenseAction, type ExpenseResult } from "@/app/actions/expenses";
import { SubmitButton, useSubmit } from "@/components/purchases/controls";
import { Notice } from "@/components/workspace/ui";
import { inputClass, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { EXPENSE_KINDS, EXPENSE_METHODS, RECEIPT_ACCEPT, RECEIPT_MAX_BYTES } from "@/lib/expenses/constants";

type Values = { title: string; categoryId: string; amount: string; date: string; branchId: string; method: string; reference: string; payee: string; description: string };
type Props = {
  slug: string;
  today: string;
  branches: { id: string; name: string }[];
  /** People who see every branch can record an expense of the whole shop. */
  shopWide: boolean;
  approves: boolean;
  categories: { id: string; name: string; kind: string }[];
  edit?: { id: string; revision: number; number: string; approved: boolean; values: Values };
};

export function ExpenseForm({ slug, today, branches, shopWide, approves, categories, edit }: Props) {
  const router = useRouter();
  const [v, setV] = useState<Values>(edit?.values ?? { title: "", categoryId: "", amount: "", date: today, branchId: branches.length === 1 || !shopWide ? (branches[0]?.id ?? "") : "", method: "cash", reference: "", payee: "", description: "" });
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState("");
  const base = `/w/${slug}/expenses`;
  const { pending, result, submit } = useSubmit((r) => router.push(`${base}/${r.id}${(r as { receipt?: string }).receipt ? "?receipt=failed" : ""}`));
  const set = (k: keyof Values) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const errors = result && !result.ok ? result.fieldErrors : undefined;
  const duplicate = result && !result.ok && (result as ExpenseResult).code === "duplicate";
  const kind = EXPENSE_KINDS.find((k) => k.value === categories.find((c) => c.id === v.categoryId)?.kind);

  const save = (confirmed: boolean) =>
    submit(async (requestKey) => {
      const r = edit ? await editExpenseAction(slug, { ...v, id: edit.id, revision: edit.revision, note }) : await createExpenseAction(slug, { ...v, requestKey, confirmed });
      if (!r.ok || !file || !r.id) return r;
      // The expense is safe already; a receipt that fails can be added again on its page.
      const form = new FormData();
      form.set("file", file);
      const added = await addExpenseReceiptAction(slug, r.id, form).catch(() => ({ ok: false }));
      return added.ok ? r : { ...r, receipt: "failed" };
    });

  const field = (k: keyof Values, label: string, control: (p: { id: string; className: string; "aria-invalid": boolean; "aria-describedby"?: string }) => React.ReactNode, hint?: string, className?: string) => (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={k} className="text-sm font-semibold text-ink">
        {label}
      </label>
      {control({ id: k, className: cn(inputClass, "mt-1.5"), "aria-invalid": Boolean(errors?.[k]), "aria-describedby": errors?.[k] || hint ? `${k}-help` : undefined })}
      {(errors?.[k] || hint) && (
        <p id={`${k}-help`} className={cn("mt-1 text-xs", errors?.[k] ? "text-critical" : "text-muted")}>
          {errors?.[k] ?? hint}
        </p>
      )}
    </div>
  );
  return (
    <form
      noValidate
      className="card mt-6 grid max-w-3xl gap-5 p-5 sm:grid-cols-2 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
    >
      {field("title", "What was it for?", (p) => <input {...p} value={v.title} onChange={set("title")} maxLength={120} placeholder="April rent" />, undefined, "sm:col-span-2")}
      {field(
        "categoryId",
        "Category",
        (p) => (
          <select {...p} value={v.categoryId} onChange={set("categoryId")}>
            <option value="">Choose</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ),
        kind?.value === "capital" ? kind.help : undefined,
      )}
      {field("amount", "Amount (₹)", (p) => <input {...p} inputMode="decimal" value={v.amount} onChange={set("amount")} placeholder="12000" />)}
      {field("date", "Date paid", (p) => <input {...p} type="date" max={today} value={v.date} onChange={set("date")} />)}
      {field("branchId", "Branch", (p) => (
        <select {...p} value={v.branchId} onChange={set("branchId")}>
          {shopWide && <option value="">Whole shop</option>}
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      ))}
      {field("method", "Paid by", (p) => (
        <select {...p} value={v.method} onChange={set("method")}>
          {EXPENSE_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      ))}
      {field("reference", "Payment reference (optional)", (p) => <input {...p} value={v.reference} onChange={set("reference")} maxLength={80} />, "UPI or bank reference. Never a full card number.")}
      {field("payee", "Paid to (optional)", (p) => <input {...p} value={v.payee} onChange={set("payee")} maxLength={120} />, undefined, "sm:col-span-2")}
      {field("description", "Notes (optional)", (p) => <textarea {...p} rows={3} value={v.description} onChange={set("description")} maxLength={500} className={cn(p.className, "h-auto py-2.5")} />, undefined, "sm:col-span-2")}
      {edit && (
        <div className="sm:col-span-2">
          <label htmlFor="note" className="text-sm font-semibold text-ink">
            Why are you changing it? (optional)
          </label>
          <input id="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={cn(inputClass, "mt-1.5")} />
          <p className="mt-1 text-xs text-muted">The old and new values are kept in the expense&apos;s history.</p>
        </div>
      )}
      {!edit && (
        <div className="sm:col-span-2">
          <label htmlFor="file" className="text-sm font-semibold text-ink">
            Receipt (optional)
          </label>
          <input
            id="file"
            type="file"
            accept={RECEIPT_ACCEPT}
            aria-describedby="file-help"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              const big = f && f.size > RECEIPT_MAX_BYTES;
              setFileProblem(big ? "Receipts must be 2.5 MB or smaller." : "");
              setFile(big ? null : f);
              if (big) e.target.value = "";
            }}
            className="mt-1.5 block w-full text-sm text-ink-soft file:me-3 file:h-10 file:cursor-pointer file:rounded-full file:border-0 file:bg-mint-100 file:px-4 file:text-sm file:font-semibold file:text-forest-900 hover:file:bg-mint-200"
          />
          <p id="file-help" className={cn("mt-1 text-xs", fileProblem ? "text-critical" : "text-muted")}>
            {fileProblem || "A photo or PDF up to 2.5 MB. Only people who can see this expense can open it."}
          </p>
        </div>
      )}
      <div className="grid gap-4 sm:col-span-2">
        {result && !result.ok && <Notice result={result} />}
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton pending={pending}>{edit ? "Save changes" : approves ? "Record expense" : "Send for approval"}</SubmitButton>
          {duplicate && (
            <button type="button" disabled={pending} onClick={() => save(true)} className={cn(secondarySmall, "h-11")}>
              It is a separate expense, record it
            </button>
          )}
        </div>
        {!approves && <p className="text-sm text-muted">The shop owner approves it before it counts in any report.</p>}
      </div>
    </form>
  );
}
