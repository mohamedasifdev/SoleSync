"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { receiveGoodsAction } from "@/app/actions/purchasing";
import { ScanBar } from "@/components/scanner/ScanBar";
import { Notice, TextInput, inputClass, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { compareSizes, countFormat } from "@/lib/inventory/constants";
import type { ScanItem } from "@/lib/scanning/contract";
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
  const [scanAs, setScanAs] = useState<"accepted" | "rejected">("accepted");
  /** Scanned pairs that are not on the order: shown so they can be set aside, never saved or added to stock. */
  const [strangers, setStrangers] = useState<{ id: string; label: string; count: number }[]>([]);
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/purchases/receipts/${r.id}`));
  const row = (id: string) => rows[id] ?? EMPTY;
  const set = (id: string, change: Partial<Row>) => setRows((p) => ({ ...p, [id]: { ...(p[id] ?? EMPTY), ...change } }));
  const digits = (s: string) => s.replace(/\D/g, "").slice(0, 5);
  const open = lines.filter((l) => l.ordered > l.received);
  const accepted = open.reduce((s, l) => s + (Number(row(l.variantId).accepted) || 0), 0);
  const rejected = open.reduce((s, l) => s + (Number(row(l.variantId).rejected) || 0), 0);
  const over = open.some((l) => Number(row(l.variantId).accepted) > l.ordered - l.received);
  const expected = open.reduce((s, l) => s + l.ordered - l.received, 0);
  const onScan = (i: ScanItem) => {
    const l = lines.find((x) => x.variantId === i.variantId);
    const left = l ? l.ordered - l.received : 0;
    if (!l || left <= 0) {
      const label = `${i.articleNumber} ${i.productName}, ${i.colour}, size ${i.size}`;
      setStrangers((list) => (list.some((s) => s.id === i.variantId) ? list.map((s) => (s.id === i.variantId ? { ...s, count: s.count + 1 } : s)) : [...list, { id: i.variantId, label, count: 1 }]));
      return { tone: "bad" as const, text: l ? "Every ordered pair of this size was received before. Set this one aside." : "Not on this order. Set this pair aside." };
    }
    const r = row(l.variantId);
    const n = Number(r[scanAs]) || 0;
    if (scanAs === "accepted" && n >= left) return { tone: "bad" as const, text: `Only ${left} pending. This extra pair was not counted.` };
    set(l.variantId, { [scanAs]: String(n + 1) });
    return { tone: "good" as const, text: scanAs === "accepted" ? `${n + 1} of ${left} accepted.` : `${n + 1} rejected. Say why in its row.` };
  };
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
    <>
      <div className="mt-6">
        <div role="radiogroup" aria-label="Scanned pairs are" className="mb-2 grid grid-cols-2 gap-1 rounded-full bg-white p-1 ring-1 ring-line sm:max-w-md">
          {(
            [
              ["accepted", "Accept scanned pairs"],
              ["rejected", "Reject scanned pairs"],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={scanAs === v} onClick={() => setScanAs(v)} className={cn("h-10 rounded-full text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mint-500", scanAs === v ? (v === "accepted" ? "bg-forest-900 text-white" : "bg-critical text-white") : "text-ink-soft hover:bg-mint-50")}>
              {label}
            </button>
          ))}
        </div>
        <ScanBar slug={slug} branchId={branchId} workflow="receiving" enabled={!pending} hint={scanAs === "accepted" ? "Scan each pair that arrived in good condition." : "Scan each damaged or wrong pair."} onItem={onScan} />
        <p className="mt-3 text-sm text-ink-soft tabular-nums" role="status">
          <span className="font-semibold text-ink">{countFormat.format(accepted + rejected)}</span> of {countFormat.format(expected)} expected pairs counted{accepted + rejected < expected && accepted + rejected > 0 ? `, ${countFormat.format(expected - accepted - rejected)} still missing` : ""}.
        </p>
        {strangers.length > 0 && (
          <div className="mt-3 rounded-2xl bg-warning-soft p-4 text-sm text-ink">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold">Scanned but not expected. These will not be added to stock.</p>
              <button type="button" onClick={() => setStrangers([])} className="font-semibold underline underline-offset-2">
                Clear
              </button>
            </div>
            <ul className="mt-1">
              {strangers.map((s) => (
                <li key={s.id}>
                  {s.count} × {s.label}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <form onSubmit={onSubmit} noValidate className="mt-5 grid grid-cols-1 gap-5">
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
    </>
  );
}
