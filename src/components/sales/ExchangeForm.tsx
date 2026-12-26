"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createExchangeAction, quoteExchangeAction, type ExchangeQuote } from "@/app/actions/sales";
import { ScanBar } from "@/components/scanner/ScanBar";
import { SubmitButton, useSubmit } from "@/components/purchases/controls";
import { Notice, SelectInput, TextInput, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { PAY_METHODS } from "@/lib/sales/constants";
import type { Catalogue as CatalogueData, CounterProduct, CounterVariant } from "@/lib/sales/queries";
import type { ScanItem } from "@/lib/scanning/contract";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Catalogue, type CatalogueFilters } from "./Catalogue";
import { PaymentFields, newPayment, readPayment } from "./PaymentFields";
import { ReturnLines, chosenLines, linesReady, scanReturn, type ReturnRows, type SoldLine } from "./ReturnLines";

type Pick = { variantId: string; quantity: number; label: string; stock: number };

/** Three steps on one page: what comes back, what the customer takes, and the difference. The server prices it. */
export function ExchangeForm({ slug, saleId, branchId, lines, filters, initial, defaultMethod }: { slug: string; saleId: string; branchId: string; lines: SoldLine[]; filters: CatalogueFilters; initial: CatalogueData; defaultMethod: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<ReturnRows>({});
  const [picks, setPicks] = useState<Pick[]>([]);
  const [quoted, setQuoted] = useState<{ for: string; quote: ExchangeQuote } | null>(null);
  const [draft, setDraft] = useState(newPayment);
  const [method, setMethod] = useState(defaultMethod);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [round, setRound] = useState(0);
  const [scanFor, setScanFor] = useState<"back" | "take">("back");
  const { pending, result, submit } = useSubmit((r) => router.push(`/w/${slug}/returns/${r.id}`));

  const ready = linesReady(rows) && picks.length > 0;
  const request = useMemo(() => ({ saleId, branchId, lines: chosenLines(rows), replacements: picks.map(({ variantId, quantity }) => ({ variantId, quantity })) }), [saleId, branchId, rows, picks]);
  const signature = ready ? `${round}:${JSON.stringify(request)}` : "";
  useEffect(() => {
    if (!signature) return;
    let live = true;
    const timer = setTimeout(async () => {
      const quote = await quoteExchangeAction(slug, request).catch(() => ({ ok: false as const, message: "The amounts could not be worked out. Check your connection." }));
      if (live) setQuoted({ for: signature, quote });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [signature, request, slug]);

  const quote = quoted?.for === signature ? quoted.quote : null;
  const good = quote?.ok ? quote : null;
  const due = Math.max(0, good?.differencePaise ?? 0);
  const payment = readPayment(draft, due);
  const add = (p: CounterProduct, v: CounterVariant) =>
    setPicks((list) => {
      const label = `${p.name}, ${v.colour}, size ${v.size}`;
      return list.some((x) => x.variantId === v.id) ? list.map((x) => (x.variantId === v.id ? { ...x, quantity: Math.min(x.quantity + 1, v.stock) } : x)) : [...list, { variantId: v.id, quantity: 1, label, stock: v.stock }];
    });
  const onScan = (i: ScanItem) => {
    if (scanFor === "back") {
      const r = scanReturn(i, lines, rows);
      setRows(r.rows);
      return r;
    }
    if (i.productStatus !== "active" || i.variantStatus !== "active") return { tone: "bad" as const, text: "This item is not for sale. Nothing was added." };
    const have = picks.find((p) => p.variantId === i.variantId)?.quantity ?? 0;
    if (have >= i.stock) return { tone: "bad" as const, text: i.stock ? `Only ${i.stock} in stock, and already chosen.` : "Out of stock here. Nothing was added." };
    setPicks((list) => (have ? list.map((p) => (p.variantId === i.variantId ? { ...p, quantity: p.quantity + 1 } : p)) : [...list, { variantId: i.variantId, quantity: 1, label: `${i.productName}, ${i.colour}, size ${i.size}`, stock: i.stock }]));
    const old = lines.find((l) => (rows[l.line]?.quantity ?? 0) > 0);
    const differs = old ? [old.articleNumber !== i.articleNumber ? `${old.articleNumber} to ${i.articleNumber}` : "", old.size !== i.size ? `size ${old.size} to ${i.size}` : "", old.colour !== i.colour ? `${old.colour} to ${i.colour}` : ""].filter(Boolean).join(", ") : "";
    return { tone: "good" as const, text: old ? (differs ? `Exchange: ${differs}.` : "Same size and colour as the pair that came back.") : "Added as the new pair." };
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!good || (due > 0 && payment.problem)) return;
    submit(async (requestKey) => {
      const r = await createExchangeAction(slug, { ...request, requestKey, refund: { method, reference }, payments: due > 0 ? payment.payload : [], confirmed: draft.confirmed, expectedDifferencePaise: good.differencePaise, notes });
      if (!r.ok && r.code === "changed") setRound((n) => n + 1);
      return r;
    });
  };

  return (
    <div className="mt-6 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid min-w-0 grid-cols-1 gap-5">
        <div>
          <div role="radiogroup" aria-label="What a scan adds" className="mb-2 grid grid-cols-2 gap-1 rounded-full bg-white p-1 ring-1 ring-line sm:max-w-md">
            {(
              [
                ["back", "Scan returned pair"],
                ["take", "Scan new pair"],
              ] as const
            ).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={scanFor === v} onClick={() => setScanFor(v)} className={cn("h-10 rounded-full text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mint-500", scanFor === v ? "bg-forest-900 text-white" : "text-ink-soft hover:bg-mint-50")}>
                {label}
              </button>
            ))}
          </div>
          <ScanBar slug={slug} branchId={branchId} workflow="return" enabled={!pending} hint={scanFor === "back" ? "Scan what the customer brought back. It is checked against this bill." : "Scan what the customer takes instead."} onItem={onScan} />
        </div>
        <section className="card overflow-hidden" aria-labelledby="back-title">
          <h2 id="back-title" className="px-5 pt-5 text-base font-bold text-ink sm:px-6">
            What the customer brought back
          </h2>
          <ReturnLines lines={lines} rows={rows} onChange={setRows} />
        </section>
        <section aria-labelledby="take-title">
          <h2 id="take-title" className="mb-3 text-base font-bold text-ink">
            What the customer takes instead
          </h2>
          <Catalogue slug={slug} branchId={branchId} filters={filters} initial={initial} taken={Object.fromEntries(picks.map((p) => [p.variantId, p.quantity]))} onPick={add} version={round} />
        </section>
      </div>
      <form onSubmit={onSubmit} noValidate className="card grid grid-cols-1 gap-4 p-5 sm:p-6 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7.5rem)] lg:overflow-y-auto">
        <h2 className="text-base font-bold text-ink">Exchange</h2>
        {picks.length > 0 && (
          <ul className="grid gap-2">
            {picks.map((p) => (
              <li key={p.variantId} className="flex items-center justify-between gap-2 rounded-xl bg-mint-50 py-1 ps-3 pe-1 text-sm">
                <span className="text-ink">
                  {p.quantity} × {p.label}
                </span>
                <button type="button" onClick={() => setPicks((l) => l.filter((x) => x !== p))} aria-label={`Remove ${p.label}`} className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white hover:text-critical">
                  <X className="size-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {!ready ? (
          <p className="text-sm text-muted">{chosenLines(rows).length === 0 ? "Choose the pairs that came back." : !linesReady(rows) ? "Say why each pair came back and its condition." : "Tap a size to choose what the customer takes."}</p>
        ) : !quote ? (
          <p className="flex items-center gap-2 text-sm text-muted" role="status">
            <LatticeLoader className="size-4" />
            Working out the difference
          </p>
        ) : !good ? (
          <Notice result={quote} />
        ) : (
          <>
            <dl className="text-sm" role="status">
              <div className="flex justify-between gap-3 py-0.5">
                <dt className="text-muted">New goods</dt>
                <dd className="text-ink tabular-nums">{formatPaise(good.totalPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3 py-0.5">
                <dt className="text-muted">Value brought back</dt>
                <dd className="text-ink tabular-nums">− {formatPaise(good.creditPaise)}</dd>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-2">
                <dt className="font-bold text-ink">{good.differencePaise > 0 ? "Customer pays" : good.differencePaise < 0 ? "Refund to customer" : "Nothing to pay"}</dt>
                <dd className="text-2xl font-bold text-ink tabular-nums">{formatPaise(Math.abs(good.differencePaise))}</dd>
              </div>
            </dl>
            {good.lines.some((l) => l.priceKept) && <p className="text-sm text-muted">Pairs of the same product keep the price already paid.</p>}
            {due > 0 && <PaymentFields duePaise={due} value={draft} onChange={setDraft} />}
            {good.differencePaise < 0 && (
              <>
                <SelectInput label="Refund by" options={PAY_METHODS} value={method} onChange={(e) => setMethod(e.target.value)} />
                {method !== "cash" && <TextInput label="Reference (optional)" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} />}
              </>
            )}
            <TextInput label="Note (optional)" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
            {due > 0 && payment.problem && <p className="text-sm font-semibold text-ink-soft">{payment.problem}</p>}
          </>
        )}
        {result && !result.ok && <Notice result={result} />}
        <SubmitButton pending={pending} disabled={!good || (due > 0 && Boolean(payment.problem))} className="h-12 text-base">
          Save exchange
        </SubmitButton>
        <Link href={`/w/${slug}/sales/${saleId}`} className={cn(secondarySmall, "h-11")}>
          Back to bill
        </Link>
      </form>
    </div>
  );
}
