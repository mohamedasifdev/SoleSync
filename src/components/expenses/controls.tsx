"use client";

import { FileText, Pencil, Plus, Upload, X } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { addExpenseReceiptAction, decideExpenseAction, removeExpenseReceiptAction, saveExpenseCategoryAction, type ExpenseResult } from "@/app/actions/expenses";
import { Dialog } from "@/components/inventory/kit";
import { ConfirmAction, SubmitButton, useSubmit } from "@/components/purchases/controls";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice } from "@/components/workspace/ui";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { EXPENSE_KINDS, MAX_RECEIPTS, RECEIPT_ACCEPT, RECEIPT_MAX_BYTES } from "@/lib/expenses/constants";

export function Decide({ slug, id, number, decide, cancel }: { slug: string; id: string; number: string; decide: boolean; cancel: boolean }) {
  const act = (decision: "approve" | "reject" | "cancel") => (x: { reason: string }) => decideExpenseAction(slug, { id, decision, reason: x.reason });
  return (
    <>
      {decide && <ConfirmAction label="Approve" title={`Approve ${number}?`} body="It will count as a cost in reports from its own date." confirmLabel="Approve" tone="primary" action={act("approve")} />}
      {decide && <ConfirmAction label="Do not approve" title={`Turn down ${number}?`} body="It stays in the list and counts nowhere. The person who recorded it can correct it and send it again." confirmLabel="Do not approve" reason action={act("reject")} />}
      {cancel && <ConfirmAction label="Cancel expense" title={`Cancel ${number}?`} body="It stays in the history with your reason, and no longer counts in reports. This cannot be undone; record a new expense if you need it again." confirmLabel="Cancel expense" reason tone="danger" action={act("cancel")} />}
    </>
  );
}

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export function Receipts({ slug, id, receipts, mayEdit }: { slug: string; id: string; receipts: { id: string; name: string; bytes: number }[]; mayEdit: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ExpenseResult | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const run = (action: () => Promise<ExpenseResult>) =>
    start(async () => {
      setResult(await action().catch(() => ({ ok: false, message: "We couldn't reach the server. Check your connection and try again." })));
    });
  return (
    <div className="grid gap-3">
      {receipts.length === 0 && <p className="text-sm text-muted">No receipt is attached.</p>}
      {receipts.length > 0 && (
        <ul className="divide-y divide-line">
          {receipts.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2">
              <FileText className="size-5 shrink-0 text-forest-800" aria-hidden="true" />
              <a href={`/api/w/${slug}/expenses/${id}/receipts/${r.id}`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-sm font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                {r.name}
              </a>
              <span className="text-xs text-muted">{size(r.bytes)}</span>
              {mayEdit && <ConfirmAction label="Remove" title="Remove this receipt?" body="The file is deleted. The expense stays, and its history notes the change." confirmLabel="Remove" tone="danger" action={() => removeExpenseReceiptAction(slug, id, r.id)} />}
            </li>
          ))}
        </ul>
      )}
      {mayEdit && receipts.length < MAX_RECEIPTS && (
        <div>
          <input
            ref={input}
            type="file"
            accept={RECEIPT_ACCEPT}
            aria-label="Choose a receipt"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > RECEIPT_MAX_BYTES) return setResult({ ok: false, message: "Receipts must be 2.5 MB or smaller." });
              const form = new FormData();
              form.set("file", file);
              run(() => addExpenseReceiptAction(slug, id, form));
            }}
          />
          <button type="button" disabled={pending} onClick={() => input.current?.click()} className={secondarySmall}>
            {pending ? <LatticeLoader className="size-4" /> : <Upload className="size-4" aria-hidden="true" />}
            {pending ? "Adding" : "Add receipt"}
          </button>
        </div>
      )}
      <Notice result={result} />
    </div>
  );
}

type Category = { id: string; name: string; kind: string; restricted: boolean; status: string };
const NEW: Category = { id: "", name: "", kind: "operating", restricted: false, status: "active" };

export function Categories({ slug, categories }: { slug: string; categories: Category[] }) {
  const [open, setOpen] = useState<Category | null>(null);
  const { pending, result, submit, clear } = useSubmit(() => setOpen(null));
  const edit = (c: Category) => {
    clear();
    setOpen(c);
  };
  const save = (c: Category) => submit(() => saveExpenseCategoryAction(slug, { id: c.id, name: c.name, kind: c.kind, restricted: c.restricted, archived: c.status === "archived" }));
  return (
    <>
      <ul className="divide-y divide-line">
        {categories.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
            <span className="min-w-0 flex-1">
              <span className={cn("text-sm font-semibold", c.status === "archived" ? "text-muted" : "text-ink")}>{c.name}</span>
              <span className="block text-xs text-muted">{[EXPENSE_KINDS.find((k) => k.value === c.kind)?.label, c.restricted && "private", c.status === "archived" && "archived"].filter(Boolean).join(", ")}</span>
            </span>
            <button type="button" onClick={() => edit(c)} aria-label={`Edit ${c.name}`} className="inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-mint-50 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500">
              <Pencil className="size-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="border-t border-line px-5 py-4 sm:px-6">
        <button type="button" onClick={() => edit(NEW)} className={primarySmall}>
          <Plus className="size-4" aria-hidden="true" />
          Add category
        </button>
      </div>
      <Dialog
        open={open !== null}
        onClose={() => setOpen(null)}
        title={open?.id ? "Edit category" : "Add category"}
        size="sm"
        footer={
          <>
            {open?.id && (
              <button type="button" disabled={pending} onClick={() => save({ ...open, status: open.status === "archived" ? "active" : "archived" })} className={cn(secondarySmall, "me-auto")}>
                {open.status === "archived" ? "Bring back" : "Archive"}
              </button>
            )}
            <SubmitButton type="button" pending={pending} onClick={() => open && save(open)} className="h-9">
              Save
            </SubmitButton>
          </>
        }
      >
        {open && (
          <div className="grid gap-5">
            <label className="block text-sm font-semibold text-ink">
              Name
              <input data-autofocus value={open.name} maxLength={60} onChange={(e) => setOpen({ ...open, name: e.target.value })} className={cn(inputClass, "mt-1.5 font-normal")} />
            </label>
            <fieldset>
              <legend className="text-sm font-semibold text-ink">Kind</legend>
              <div className="mt-2 grid gap-2">
                {EXPENSE_KINDS.map((k) => (
                  <label key={k.value} className="flex gap-2.5 text-sm">
                    <input type="radio" name="kind" checked={open.kind === k.value} onChange={() => setOpen({ ...open, kind: k.value })} className="mt-0.5 size-4 shrink-0 accent-forest-900" />
                    <span>
                      <span className="font-medium text-ink">{k.label}</span>
                      <span className="block text-muted">{k.help}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex gap-2.5 text-sm">
              <input type="checkbox" checked={open.restricted} onChange={(e) => setOpen({ ...open, restricted: e.target.checked })} className="mt-0.5 size-4 shrink-0 accent-forest-900" />
              <span>
                <span className="font-medium text-ink">Private</span>
                <span className="block text-muted">Only owners see these expenses. Managers do not, even when they can see other expenses.</span>
              </span>
            </label>
            {open.id && <p className="text-sm text-muted">Past expenses keep the kind they were recorded with. The new name and privacy apply to them too.</p>}
            {result && !result.ok && <Notice result={result} />}
          </div>
        )}
      </Dialog>
    </>
  );
}

/** Shown once after saving, when the receipt could not be uploaded with the expense. */
export function ReceiptNotice() {
  const [shown, setShown] = useState(true);
  if (!shown) return null;
  return (
    <p role="alert" className="mt-4 flex items-start gap-3 rounded-xl bg-warning-soft px-4 py-3 text-sm text-ink">
      <span className="flex-1">The expense is saved, but its receipt could not be uploaded. Add it again below.</span>
      <button type="button" onClick={() => setShown(false)} aria-label="Dismiss" className="rounded-full p-0.5 text-muted hover:text-ink">
        <X className="size-4" aria-hidden="true" />
      </button>
    </p>
  );
}
