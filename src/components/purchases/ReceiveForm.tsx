"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { receiveGoodsAction } from "@/app/actions/purchasing";
import { Notice, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { compareSizes, countFormat } from "@/lib/inventory/constants";
import { SubmitButton, useSubmit } from "./controls";

export type PendingLine = { variantId: string; productName: string; articleNumber: string; colour: string; size: string; ordered: number; received: number };
type Row = { accepted: string; rejected: string; reason: string };
const EMPTY: Row = { accepted: "", rejected: "", reason: "" };

/**
 * Count a delivery against its order. Pairs accepted go into stock; pairs
 * rejected are recorded with a reason and stay pending.
 */
export function ReceiveForm({ slug, orderId, branchId, branchName, lines, today }: { slug: string; orderId: string; branchId: string; branchName: string; lines: PendingLine[]; today: string }) {
  const router = useRouter();
  const [head, setHead] = useState({ receivedDate: today, deliveryRef: "", notes: "" });
  const [rows, setRows] = useState<Record<string, Row>>({});
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/purchases/receipts/${r.id}`));
  const row = (id: string) => rows[id] ?? EMPTY;
  const set = (id: string, change: Partial<Row>) => setRows((p) => ({ ...p, [id]: { ...(p[id] ?? EMPTY), ...change } }));
  const digits = (s: string) => s.replace(/\D/g, "").slice(0, 5);
  const open = lines.filter((l) => l.ordered > l.received);
  const accepted = open.reduce((s, l) => s + (Number(row(l.variantId).accepted) || 0), 0);
  const rejected = open.reduce((s, l) => s + (Number(row(l.variantId).rejected) || 0), 0);
  const over = open.some((l) => Number(row(l.variantId).accepted) > l.ordered - l.received);
  const products = [...new Set(open.map((l) => l.articleNumber))];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit((requestKey) =>
      receiveGoodsAction(slug, {
        requestKey,
        orderId,
        branchId,
        ...head,
        lines: open.map((l) => ({ variantId: l.variantId, accepted: Number(row(l.variantId).accepted) || 0, rejected: Number(row(l.variantId).rejected) || 0, rejectReason: row(l.variantId).reason })),
      }),
    );
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 gap-5">
      <div className="card grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
        <TextInput label="Received on" type="date" max={today} value={head.receivedDate} onChange={(e) => setHead((p) => ({ ...p, receivedDate: e.target.value }))} error={result?.fieldErrors?.receivedDate} />
        <TextInput label="Delivery challan or reference" maxLength={60} value={head.deliveryRef} onChange={(e) => setHead((p) => ({ ...p, deliveryRef: e.target.value }))} error={result?.fieldErrors?.deliveryRef} />
        <TextInput label="Notes" maxLength={1000} value={head.notes} onChange={(e) => setHead((p) => ({ ...p, notes: e.target.value }))} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Receiving at {branchName}. Count the pairs and enter what you accept.</p>
        <button type="button" onClick={() => setRows(Object.fromEntries(open.map((l) => [l.variantId, { ...EMPTY, accepted: String(l.ordered - l.received) }])))} className={secondarySmall}>
          Everything pending arrived
        </button>
      </div>

      {products.map((article) => {
        const items = open.filter((l) => l.articleNumber === article).sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size));
        return (
          <section key={article} className="card overflow-hidden">
            <h2 className="px-4 pt-4 pb-2 font-bold text-ink sm:px-6">
              {items[0].productName} <span className="font-normal text-muted">{article}</span>
            </h2>
            <ul className="divide-y divide-line border-t border-line">
              {items.map((l) => {
                const r = row(l.variantId);
                const left = l.ordered - l.received;
                const label = `${l.colour}, size ${l.size}`;
                const tooMany = Number(r.accepted) > left;
                return (
                  <li key={l.variantId} className="grid grid-cols-2 items-start gap-x-3 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_7rem_7rem_minmax(0,1fr)] sm:px-6">
                    <div className="col-span-2 sm:col-span-1">
                      <p className="font-semibold text-ink">{label}</p>
                      <p className="text-xs text-muted">
                        Ordered {l.ordered}, received {l.received}, pending {left}
                      </p>
                    </div>
                    <label className="text-xs font-semibold text-ink">
                      Accepted
                      <input inputMode="numeric" aria-label={`Accepted, ${article} ${label}`} aria-invalid={tooMany || undefined} value={r.accepted} placeholder="0" onChange={(e) => set(l.variantId, { accepted: digits(e.target.value) })} className={cn(inputClass, "mt-1 tabular-nums")} />
                      {tooMany && <span className="text-critical">Only {left} pending</span>}
                    </label>
                    <label className="text-xs font-semibold text-ink">
                      Rejected
                      <input inputMode="numeric" aria-label={`Rejected, ${article} ${label}`} value={r.rejected} placeholder="0" onChange={(e) => set(l.variantId, { rejected: digits(e.target.value) })} className={cn(inputClass, "mt-1 tabular-nums")} />
                    </label>
                    {Number(r.rejected) > 0 && (
                      <label className="col-span-2 text-xs font-semibold text-ink sm:col-span-1">
                        Why rejected
                        <input aria-label={`Rejection reason, ${article} ${label}`} value={r.reason} maxLength={200} onChange={(e) => set(l.variantId, { reason: e.target.value })} className={cn(inputClass, "mt-1")} />
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {result && !result.ok && <Notice result={result} />}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending} disabled={accepted + rejected === 0 || over}>
          Receive {countFormat.format(accepted)} {accepted === 1 ? "pair" : "pairs"} into stock
        </SubmitButton>
        <Link href={`/w/${slug}/purchases/orders/${orderId}`} className={cn(secondarySmall, "h-11")}>
          Cancel
        </Link>
        {rejected > 0 && <p className="text-sm text-muted">{rejected} rejected, not added to stock.</p>}
      </div>
    </form>
  );
}
