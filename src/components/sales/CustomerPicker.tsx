"use client";

import { UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { createCustomerAction, type SaleResult } from "@/app/actions/sales";
import { Dialog } from "@/components/inventory/kit";
import { Notice, TextInput, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { mobileKey } from "@/lib/sales/constants";
import type { CustomerPick } from "@/lib/sales/queries";
import { LatticeLoader } from "@/components/ui/LatticeLoader";

/** Find a customer by name or mobile, or add one with just those two details. */
export type FindCustomers = (q: string, signal: AbortSignal) => Promise<CustomerPick[]>;
export function CustomerPicker({ slug, open, onClose, onPick, find, local = false }: { slug: string; open: boolean; onClose: () => void; onPick: (c: CustomerPick) => void; find?: FindCustomers; /** Without internet a new customer is written on the bill, and added to the shop when it is synchronized. */ local?: boolean }) {
  return (
    <Dialog open={open} onClose={onClose} title="Customer" size="sm">
      <Picker slug={slug} onPick={onPick} find={find} local={local} />
    </Dialog>
  );
}

function Picker({ slug, onPick, find, local }: { slug: string; onPick: (c: CustomerPick) => void; find?: FindCustomers; local: boolean }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<CustomerPick[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      if (q.trim().length < 2) return setFound(null);
      try {
        if (find) setFound(await find(q, controller.signal));
        else {
          const res = await fetch(`/api/w/${slug}/customers?q=${encodeURIComponent(q)}`, { signal: controller.signal, cache: "no-store" });
          if (!res.ok) throw new Error();
          setFound((await res.json()).customers);
        }
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, slug, find]);

  if (adding) return <NewCustomer slug={slug} local={local} seed={q} onBack={() => setAdding(false)} onDone={onPick} />;
  return (
    <div className="grid grid-cols-1 gap-4">
      <input data-autofocus="" type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers by name or mobile number" placeholder="Name or mobile number" className={cn(inputClass, "h-12")} />
      {failed && <p role="alert" className="text-sm text-critical">Customers could not be loaded. Check your connection.</p>}
      {found && found.length > 0 && (
        <ul className="-mx-2">
          {found.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(c)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-start hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
                <span className="truncate font-semibold text-ink">{c.name}</span>
                <span className="shrink-0 text-sm text-muted tabular-nums">{c.mobile}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-sm text-muted">
        {found?.length === 0 ? "No customer matches." : found ? "" : "Type at least two letters or digits."}
      </p>
      <button type="button" onClick={() => setAdding(true)} className={cn(secondarySmall, "h-11")}>
        <UserPlus className="size-4" aria-hidden="true" />
        Add a new customer
      </button>
    </div>
  );
}

function NewCustomer({ slug, local, seed, onBack, onDone }: { slug: string; local: boolean; seed: string; onBack: () => void; onDone: (c: CustomerPick) => void }) {
  const numeric = /\d{4}/.test(seed);
  const [name, setName] = useState(numeric ? "" : seed);
  const [mobile, setMobile] = useState(numeric ? seed : "");
  const [result, setResult] = useState<SaleResult | null>(null);
  const [pending, setPending] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (local) {
      const digits = mobileKey(mobile);
      const fieldErrors = { name: name.trim() ? undefined : "Enter the customer's name.", mobile: /^[6-9]\d{9}$/.test(digits) ? undefined : "Enter a 10-digit Indian mobile number." };
      if (fieldErrors.name || fieldErrors.mobile) return setResult({ ok: false, fieldErrors });
      return onDone({ id: "", name: name.trim(), mobile: digits, gstin: "" });
    }
    setPending(true);
    try {
      const r = await createCustomerAction(slug, { name, mobile }, { quiet: true });
      if (r.ok && r.id) return onDone({ id: r.id, name: name.trim(), mobile: mobile.replace(/\D/g, "").slice(-10), gstin: "" });
      setResult(r);
    } catch {
      setResult({ ok: false, message: "We couldn't reach the server. Try again." });
    } finally {
      setPending(false);
    }
  };
  return (
    <form onSubmit={save} noValidate className="grid grid-cols-1 gap-4">
      <TextInput label="Name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} error={result?.fieldErrors?.name} />
      <TextInput label="Mobile number" inputMode="tel" autoComplete="off" value={mobile} onChange={(e) => setMobile(e.target.value)} error={result?.id ? undefined : result?.fieldErrors?.mobile} />
      {result && !result.ok && (result.id || !result.fieldErrors) && <Notice result={result} />}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cn(primarySmall, "h-11 px-5")}>
          {pending && <LatticeLoader className="size-4" />}
          Add to bill
        </button>
        <button type="button" onClick={onBack} className={cn(secondarySmall, "h-11")}>
          Back to search
        </button>
      </div>
    </form>
  );
}
