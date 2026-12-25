"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { adjustBalanceAction, applyCreditAction, recordPaymentAction, recordRefundAction } from "@/app/actions/purchasing";
import { Dialog } from "@/components/inventory/kit";
import { Notice, SelectInput, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise, paiseToInput, rupeesToPaise } from "@/lib/inventory/constants";
import { PAYMENT_METHODS, formatDate } from "@/lib/purchases/constants";
import { SubmitButton, useSubmit } from "./controls";

export type Bill = { id: string; number: string; dueDate: string; outstanding: number; overdue: boolean };

/** Shares an amount over bills, oldest due first. */
function oldestFirst(bills: Bill[], amount: number) {
  let left = amount;
  const out: Record<string, string> = {};
  for (const b of bills) {
    const take = Math.min(left, b.outstanding);
    if (take > 0) out[b.id] = paiseToInput(take);
    left -= take;
  }
  return out;
}

function BillList({ bills, values, onChange }: { bills: Bill[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  if (bills.length === 0) return <p className="text-sm text-muted">No bills are outstanding.</p>;
  return (
    <ul className="divide-y divide-line rounded-2xl ring-1 ring-line">
      {bills.map((b) => {
        const over = (rupeesToPaise(values[b.id] ?? "") ?? 0) > b.outstanding;
        return (
          <li key={b.id} className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-3 px-3 py-2">
            <div className="min-w-0 text-sm">
              <p className="truncate font-semibold text-ink">{b.number}</p>
              <p className={cn("text-xs", b.overdue ? "font-semibold text-critical" : "text-muted")}>
                {formatPaise(b.outstanding)} outstanding{b.dueDate && `, ${b.overdue ? "overdue since" : "due"} ${formatDate(b.dueDate)}`}
              </p>
            </div>
            <input inputMode="decimal" aria-label={`Amount for ${b.number}`} aria-invalid={over || undefined} value={values[b.id] ?? ""} placeholder="0" onChange={(e) => onChange({ ...values, [b.id]: e.target.value })} className={cn(inputClass, "h-10 text-right tabular-nums")} />
          </li>
        );
      })}
    </ul>
  );
}

const allocationsOf = (values: Record<string, string>) => Object.entries(values).filter(([, v]) => (rupeesToPaise(v) ?? 0) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount }));
const sumOf = (values: Record<string, string>) => Object.values(values).reduce((s, v) => s + (rupeesToPaise(v) ?? 0), 0);

export function PaymentForm({ slug, supplierId, bills, today, initialBill }: { slug: string; supplierId: string; bills: Bill[]; today: string; initialBill?: string }) {
  const router = useRouter();
  const first = bills.find((b) => b.id === initialBill);
  const [head, setHead] = useState({ date: today, amount: first ? paiseToInput(first.outstanding) : "", method: "cash", reference: "", notes: "" });
  const [values, setValues] = useState<Record<string, string>>(first ? { [first.id]: paiseToInput(first.outstanding) } : {});
  const [split, setSplit] = useState(false);
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/purchases/payments/${r.id}`));
  const amount = rupeesToPaise(head.amount) ?? 0;
  const allocated = sumOf(values);
  const field = (k: keyof typeof head) => ({ value: head[k], onChange: (e: { target: { value: string } }) => setHead((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((requestKey) => recordPaymentAction(slug, { requestKey, supplierId, ...head, allocations: allocationsOf(values) }));
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 max-w-3xl gap-5">
      <div className="card grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
        <TextInput
          label="Amount paid ₹"
          inputMode="decimal"
          {...field("amount")}
          onChange={(e) => {
            const typed = e.target.value;
            setHead((p) => ({ ...p, amount: typed }));
            // Opened from one bill: a part payment pays part of that bill, until the split is changed by hand.
            if (first && !split) setValues({ [first.id]: paiseToInput(Math.min(rupeesToPaise(typed) ?? 0, first.outstanding)) });
          }}
        />
        <TextInput label="Payment date" type="date" max={today} {...field("date")} />
        <SelectInput label="Paid by" options={PAYMENT_METHODS} {...field("method")} />
        <TextInput label="Reference" hint="UPI, cheque or transaction number." maxLength={60} {...field("reference")} />
        <TextInput label="Notes" className="sm:col-span-2" maxLength={500} {...field("notes")} />
      </div>

      <div className="card grid gap-3 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-ink">Which bills does this pay?</h2>
          <button type="button" disabled={!amount || bills.length === 0} onClick={() => { setSplit(true); setValues(oldestFirst(bills, amount)); }} className={secondarySmall}>
            Oldest first
          </button>
        </div>
        <BillList bills={bills} values={values} onChange={(v) => { setSplit(true); setValues(v); }} />
        <p className={cn("text-sm", allocated > amount ? "font-semibold text-critical" : "text-muted")} role="status">
          {allocated > amount
            ? `${formatPaise(allocated - amount)} more allocated than paid.`
            : amount > allocated
              ? `${formatPaise(allocated)} allocated. ${formatPaise(amount - allocated)} will be kept as an advance.`
              : `${formatPaise(allocated)} allocated.`}
        </p>
        {result?.fieldErrors?.allocations && <p className="text-sm font-medium text-critical">{result.fieldErrors.allocations}</p>}
      </div>

      {result && !result.ok && <Notice result={result} />}
      <div>
        <SubmitButton pending={pending} disabled={amount <= 0 || allocated > amount}>
          Record payment
        </SubmitButton>
      </div>
    </form>
  );
}

export type Credit = { type: "payment" | "return" | "account"; id: string; label: string; amount: number };

export function ApplyCredit({ slug, supplierId, credits, bills }: { slug: string; supplierId: string; credits: Credit[]; bills: Bill[] }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const credit = credits[Math.min(index, credits.length - 1)];
  const targets = credit?.type === "account" ? bills.filter((b) => b.id !== "account") : bills;
  const { pending, result, submit, clear } = useSubmit(() => {
    setOpen(false);
    setValues({});
    setIndex(0);
  });
  if (!credit || bills.length === 0) return null;
  const allocated = sumOf(values);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          clear();
          setValues(oldestFirst(targets, credit.amount));
          setOpen(true);
        }}
        className={secondarySmall}
      >
        Use credit on bills
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Use credit on bills"
        description="Moves credit you already hold onto outstanding bills. The balance does not change."
        footer={
          <SubmitButton type="button" pending={pending} disabled={allocated <= 0 || allocated > credit.amount} onClick={() => submit((requestKey) => applyCreditAction(slug, { requestKey, supplierId, sourceType: credit.type, sourceId: credit.id, allocations: allocationsOf(values) }))} className="h-9">
            Apply {formatPaise(allocated)}
          </SubmitButton>
        }
      >
        <div className="grid gap-4">
          <SelectInput
            label="Credit to use"
            options={credits.map((c, i) => ({ value: String(i), label: `${c.label}: ${formatPaise(c.amount)}` }))}
            value={String(index)}
            onChange={(e) => {
              const i = Number(e.target.value);
              setIndex(i);
              setValues(oldestFirst(credits[i].type === "account" ? bills.filter((b) => b.id !== "account") : bills, credits[i].amount));
            }}
          />
          <BillList bills={targets} values={values} onChange={setValues} />
          {result && !result.ok && <Notice result={result} />}
        </div>
      </Dialog>
    </>
  );
}

export function AdjustBalance({ slug, supplierId, today }: { slug: string; supplierId: string; today: string }) {
  const [open, setOpen] = useState(false);
  const blank = { kind: "credit_note", amount: "", date: today, reference: "", reason: "" };
  const [v, setV] = useState(blank);
  const { pending, result, submit, clear } = useSubmit(() => {
    setOpen(false);
    setV(blank);
  });
  const field = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          clear();
          setOpen(true);
        }}
        className={secondarySmall}
      >
        Credit note or adjustment
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Credit note or adjustment"
        description="Adds a ledger entry. Entries are never edited: correct a mistake with an opposite entry."
        footer={
          <SubmitButton type="button" pending={pending} disabled={!v.amount || v.reason.trim().length < 3} onClick={() => submit((requestKey) => adjustBalanceAction(slug, { requestKey, supplierId, ...v }))} className="h-9">
            Add to ledger
          </SubmitButton>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectInput
            label="Entry"
            className="sm:col-span-2"
            options={[
              { value: "credit_note", label: "Supplier credit note (you owe less)" },
              { value: "decrease", label: "Correction: you owe less" },
              { value: "increase", label: "Correction: you owe more" },
            ]}
            {...field("kind")}
          />
          <TextInput label="Amount ₹" inputMode="decimal" {...field("amount")} />
          <TextInput label="Date" type="date" max={today} {...field("date")} />
          <TextInput label="Credit note or reference number" className="sm:col-span-2" maxLength={60} {...field("reference")} />
          <TextInput label="Reason" className="sm:col-span-2" maxLength={200} {...field("reason")} />
          {result && !result.ok && <Notice result={result} className="sm:col-span-2" />}
        </div>
      </Dialog>
    </>
  );
}

export function RecordRefund({ slug, returnId, waiting, today, returnDate }: { slug: string; returnId: string; waiting: number; today: string; returnDate: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ amount: paiseToInput(waiting), date: today, method: "cash", reference: "" });
  const { pending, result, submit, clear } = useSubmit(() => setOpen(false));
  const field = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value })), error: result?.fieldErrors?.[k] });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          clear();
          setV((p) => ({ ...p, amount: paiseToInput(waiting) }));
          setOpen(true);
        }}
        className={secondarySmall}
      >
        Record refund
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Refund received"
        size="sm"
        description={`Up to ${formatPaise(waiting)} of this return is waiting.`}
        footer={
          <SubmitButton type="button" pending={pending} onClick={() => submit((requestKey) => recordRefundAction(slug, { requestKey, returnId, ...v }))} className="h-9">
            Record refund
          </SubmitButton>
        }
      >
        <div className="grid gap-4">
          <TextInput label="Amount ₹" inputMode="decimal" {...field("amount")} />
          <TextInput label="Date" type="date" min={returnDate} max={today} {...field("date")} />
          <SelectInput label="Received by" options={PAYMENT_METHODS} {...field("method")} />
          <TextInput label="Reference" maxLength={60} {...field("reference")} />
          {result && !result.ok && <Notice result={result} />}
        </div>
      </Dialog>
    </>
  );
}
