"use client";

import { ArrowLeftRight, Bell, PackageMinus, PackagePlus, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { adjustStockAction, setThresholdsAction, type InventoryResult } from "@/app/actions/inventory";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { MANUAL_MOVEMENT_TYPES, MOVEMENT_TYPES, compareSizes, countFormat, normalizeKey, stockState, type ManualMovementType } from "@/lib/inventory/constants";
import type { VariantView } from "@/lib/inventory/products";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Swatch, newRequestKey } from "./kit";

type Branch = { id: string; name: string; status: "active" | "inactive" };
type Mode = { kind: "view" } | { kind: "adjust"; type: ManualMovementType; key: string } | { kind: "threshold" };

const TYPE_HELP: Record<ManualMovementType, string> = {
  stock_in: "Pairs received or found. Enter how many to add for each size.",
  stock_out: "Pairs taken out for another reason than a sale (samples, gifts). Enter how many to remove.",
  correction: "Enter the number of pairs you counted on the shelf. Only sizes where the count differs are changed.",
  damaged: "Pairs that cannot be sold. Enter how many to remove.",
  missing: "Pairs that cannot be found. Enter how many to remove.",
  opening: "Stock you had before using SoleSync. Only for sizes with no stock history at this branch.",
};

/**
 * The size × colour stock grid for one product, per branch or for all the
 * branches in view. Members who may change stock switch it into an
 * adjustment (stock in/out, count correction, damaged, missing, opening) or
 * alert-level mode for one branch.
 */
export function StockPanel({
  slug,
  productId,
  productStatus,
  sizes,
  colours,
  variants,
  branches,
  adjustable,
  defaultThreshold,
  canTransfer,
}: {
  slug: string;
  productId: string;
  productStatus: string;
  sizes: string[];
  colours: { name: string; hex: string }[];
  variants: VariantView[];
  branches: Branch[];
  /** Branch ids where this member may change stock. */
  adjustable: string[];
  defaultThreshold: number;
  canTransfer: boolean;
}) {
  const [branch, setBranch] = useState<string>(branches.length === 1 ? branches[0].id : "all");
  const [mode, setMode] = useState<Mode>({ kind: "view" });
  const [values, setValues] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();

  // Rows: the product's colours, then any retired colour that still has variants. Columns: sizes likewise.
  const colourRows = useMemo(() => {
    const list = [...colours];
    for (const v of variants) if (!list.some((c) => normalizeKey(c.name) === normalizeKey(v.colour))) list.push({ name: v.colour, hex: v.colourHex });
    return list;
  }, [colours, variants]);
  const sizeCols = useMemo(() => {
    const list = [...sizes];
    for (const v of variants) if (!list.some((s) => normalizeKey(s) === normalizeKey(v.size))) list.push(v.size);
    return list.sort(compareSizes);
  }, [sizes, variants]);
  const byKey = useMemo(() => new Map(variants.map((v) => [`${normalizeKey(v.size)}|${normalizeKey(v.colour)}`, v])), [variants]);

  const cellOf = (v: VariantView) => {
    if (branch === "all") {
      const cells = Object.values(v.stock);
      if (cells.length === 0) return null;
      const quantity = cells.reduce((s, c) => s + c.quantity, 0);
      const low = cells.some((c) => stockState(c.quantity, c.threshold) === "low");
      return { quantity, state: quantity <= 0 ? "out" : low ? "low" : "ok", threshold: null as number | null };
    }
    const c = v.stock[branch];
    if (!c) return null;
    return { quantity: c.quantity, state: stockState(c.quantity, c.threshold), threshold: c.threshold };
  };

  const canAdjustHere = branch !== "all" && adjustable.includes(branch);
  const branchName = branches.find((b) => b.id === branch)?.name;
  const editing = mode.kind !== "view";
  const total = variants.reduce((s, v) => s + (cellOf(v)?.quantity ?? 0), 0);

  function enter(next: Mode) {
    setResult(null);
    setReason("");
    setReference("");
    if (next.kind === "adjust" && next.type === "correction") {
      setValues(Object.fromEntries(variants.map((v) => [v.id, String(v.stock[branch]?.quantity ?? 0)])));
    } else if (next.kind === "threshold") {
      setValues(Object.fromEntries(variants.map((v) => [v.id, String(v.stock[branch]?.threshold ?? defaultThreshold)])));
    } else setValues({});
    setMode(next);
  }

  function changes() {
    if (mode.kind !== "adjust") return [];
    return variants
      .filter((v) => values[v.id] !== undefined && values[v.id] !== "")
      .map((v) => ({ v, n: Number(values[v.id]), current: v.stock[branch]?.quantity ?? 0 }))
      .filter(({ n, current }) => (mode.type === "correction" ? n !== current : n > 0));
  }

  const list = changes();
  const direction = mode.kind === "adjust" ? MOVEMENT_TYPES[mode.type].direction : null;
  const net = list.reduce((s, { n, current }) => s + (direction === "set" ? n - current : direction === "in" ? n : -n), 0);
  const overdraw = direction === "out" ? list.find(({ n, current }) => n > current) : undefined;

  function submit() {
    if (mode.kind === "threshold") {
      const cells = variants.filter((v) => values[v.id] !== "" && Number(values[v.id]) !== (v.stock[branch]?.threshold ?? defaultThreshold)).map((v) => ({ variantId: v.id, threshold: Number(values[v.id]) }));
      if (cells.length === 0) return setMode({ kind: "view" });
      start(async () => {
        const r = await setThresholdsAction(slug, { productId, branchId: branch, cells }).catch(() => ({ ok: false, message: "We couldn't reach the server. Try again." }) as InventoryResult);
        setResult(r);
        if (r.ok) setMode({ kind: "view" });
      });
      return;
    }
    if (mode.kind !== "adjust") return;
    const cells = list.map(({ v, n, current }) => ({ variantId: v.id, quantity: n, expected: mode.type === "correction" ? current : null }));
    start(async () => {
      const r = await adjustStockAction(slug, { requestKey: mode.key, productId, branchId: branch, type: mode.type, reason, reference, cells }).catch(
        () => ({ ok: false, message: "We couldn't reach the server. Your change may not be saved; check the stock history before trying again." }) as InventoryResult,
      );
      setResult(r);
      if (r.ok) setMode({ kind: "view" });
    });
  }

  return (
    <section aria-labelledby="stock-title" className="card min-w-0 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="stock-title" className="text-base font-bold text-ink">
            Stock by size and colour
          </h2>
          <p className="text-sm text-muted">
            {branch === "all" ? (branches.length > 1 ? `All ${branches.length} branches` : "All branches") : branchName}: <span className="font-semibold text-ink tabular-nums">{countFormat.format(total)}</span> pairs
          </p>
        </div>
        {branches.length > 1 && (
          <div>
            <label htmlFor="stock-branch" className="sr-only">
              Branch
            </label>
            <select
              id="stock-branch"
              value={branch}
              disabled={editing}
              onChange={(e) => setBranch(e.target.value)}
              className={cn(inputClass, "h-10 w-auto min-w-44 pe-8")}
            >
              <option value="all">All branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.status === "inactive" ? " (inactive)" : ""}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {!editing && (adjustable.length > 0 || canTransfer) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {adjustable.length > 0 &&
            (canAdjustHere ? (
              <>
                <button type="button" className={primarySmall} onClick={() => enter({ kind: "adjust", type: "stock_in", key: newRequestKey() })} disabled={productStatus === "archived"}>
                  <PackagePlus className="size-4" aria-hidden="true" />
                  Adjust stock
                </button>
                <button type="button" className={secondarySmall} onClick={() => enter({ kind: "threshold" })}>
                  <Bell className="size-4" aria-hidden="true" />
                  Alert levels
                </button>
              </>
            ) : (
              <p className="flex items-center gap-2 rounded-xl bg-mint-50 px-3 py-2 text-sm text-ink-soft ring-1 ring-line">
                <PackageMinus className="size-4 text-muted" aria-hidden="true" />
                Choose one branch to adjust its stock.
              </p>
            ))}
          {canTransfer && branches.filter((b) => b.status === "active").length > 1 && (
            <Link href={`/w/${slug}/inventory/transfers?product=${productId}`} className={secondarySmall}>
              <ArrowLeftRight className="size-4" aria-hidden="true" />
              Transfer
            </Link>
          )}
        </div>
      )}

      {mode.kind === "adjust" && (
        <div className="mt-4 rounded-2xl bg-mint-50 p-4 ring-1 ring-line">
          <div className="flex items-start justify-between gap-3">
            <fieldset>
              <legend className="text-sm font-semibold text-ink">Adjust stock at {branchName}</legend>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {MANUAL_MOVEMENT_TYPES.map((t) => (
                  <label
                    key={t}
                    className={cn(
                      "inline-flex h-8 cursor-pointer items-center rounded-full px-3 text-sm font-semibold ring-1 has-focus-visible:ring-2 has-focus-visible:ring-mint-500",
                      mode.type === t ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line hover:bg-mint-100",
                    )}
                  >
                    <input type="radio" name="adjust-type" className="sr-only" checked={mode.type === t} onChange={() => enter({ kind: "adjust", type: t, key: newRequestKey() })} />
                    {MOVEMENT_TYPES[t].label}
                  </label>
                ))}
              </div>
            </fieldset>
            <button type="button" onClick={() => setMode({ kind: "view" })} aria-label="Cancel adjustment" className="-me-1 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-2 text-sm text-ink-soft">{TYPE_HELP[mode.type]}</p>
        </div>
      )}
      {mode.kind === "threshold" && (
        <div className="mt-4 flex items-start justify-between gap-3 rounded-2xl bg-mint-50 p-4 ring-1 ring-line">
          <p className="text-sm text-ink-soft">
            <span className="font-semibold text-ink">Low-stock alert levels at {branchName}.</span> A size is flagged as low when it has this many pairs or fewer.
          </p>
          <button type="button" onClick={() => setMode({ kind: "view" })} aria-label="Cancel" className="-me-1 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="relative -mx-5 mt-4 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
        <table className="border-separate border-spacing-1 text-sm">
          <caption className="sr-only">
            Pairs in stock for each colour and size{branch === "all" ? " across all branches" : ` at ${branchName}`}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-white pe-3 text-left text-xs font-medium text-muted">
                Colour / size
              </th>
              {sizeCols.map((s) => (
                <th key={s} scope="col" className="min-w-14 text-center text-xs font-semibold text-ink">
                  {s}
                </th>
              ))}
              <th scope="col" className="ps-2 text-right text-xs font-medium text-muted">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {colourRows.map((c) => {
              const rowTotal = sizeCols.reduce((sum, s) => {
                const v = byKey.get(`${normalizeKey(s)}|${normalizeKey(c.name)}`);
                return sum + (v ? (cellOf(v)?.quantity ?? 0) : 0);
              }, 0);
              return (
                <tr key={c.name}>
                  <th scope="row" className="sticky left-0 z-10 bg-white pe-3 text-left font-semibold whitespace-nowrap text-ink">
                    <span className="inline-flex items-center gap-2">
                      <Swatch hex={c.hex} />
                      {c.name}
                    </span>
                  </th>
                  {sizeCols.map((s) => {
                    const v = byKey.get(`${normalizeKey(s)}|${normalizeKey(c.name)}`);
                    if (!v) return <td key={s} aria-label="Not offered" className="h-11 rounded-lg bg-[repeating-linear-gradient(135deg,transparent_0_5px,#e6f4ec_5px_7px)]" />;
                    const cell = cellOf(v);
                    const label = `${c.name}, size ${s}`;
                    if (editing && !(v.status === "inactive" && mode.kind === "adjust" && direction === "in")) {
                      const current = v.stock[branch]?.quantity ?? 0;
                      const raw = values[v.id] ?? "";
                      const bad = direction === "out" && Number(raw) > current;
                      return (
                        <td key={s} className="text-center">
                          <input
                            inputMode="numeric"
                            aria-label={mode.kind === "threshold" ? `Alert level for ${label}` : `${label}, now ${current}`}
                            aria-invalid={bad || undefined}
                            value={raw}
                            placeholder={mode.kind === "adjust" && direction !== "set" ? "0" : ""}
                            onChange={(e) => setValues((p) => ({ ...p, [v.id]: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
                            className={cn(
                              "h-11 w-14 rounded-lg bg-white text-center text-sm font-semibold text-ink tabular-nums ring-1 ring-line placeholder:text-muted/50 focus:ring-2 focus:ring-mint-500 focus:outline-none",
                              bad && "ring-2 ring-critical",
                            )}
                          />
                          {mode.kind === "adjust" && <span className="block text-[11px] leading-tight text-muted tabular-nums">now {current}</span>}
                        </td>
                      );
                    }
                    if (!cell) {
                      return (
                        <td key={s} className="h-11 rounded-lg text-center text-muted ring-1 ring-line ring-inset">
                          <span aria-hidden="true">–</span>
                          <span className="sr-only">{label}: never stocked here</span>
                        </td>
                      );
                    }
                    return (
                      <td
                        key={s}
                        className={cn(
                          "h-11 rounded-lg text-center font-semibold tabular-nums",
                          cell.state === "out" && "bg-critical-soft text-critical",
                          cell.state === "low" && "bg-warning-soft text-warning",
                          cell.state === "ok" && "bg-mint-50 text-ink",
                          v.status === "inactive" && "opacity-50",
                        )}
                        title={cell.threshold !== null ? `Alert at ${cell.threshold}` : undefined}
                      >
                        {cell.quantity}
                        <span className="sr-only">
                          {" "}
                          pairs of {label}
                          {cell.state === "out" ? ", out of stock" : cell.state === "low" ? ", low stock" : ""}
                          {v.status === "inactive" ? ", inactive" : ""}
                        </span>
                      </td>
                    );
                  })}
                  <td className="ps-2 text-right font-semibold text-ink tabular-nums">{countFormat.format(rowTotal)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!editing && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
          <li className="flex items-center gap-1.5">
            <span className="size-3 rounded bg-mint-50 ring-1 ring-line" aria-hidden="true" />
            In stock
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-3 rounded bg-warning-soft ring-1 ring-warning/30" aria-hidden="true" />
            Low (at or below alert level)
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-3 rounded bg-critical-soft ring-1 ring-critical/25" aria-hidden="true" />
            Out of stock
          </li>
          <li className="flex items-center gap-1.5">
            <span className="text-sm leading-none" aria-hidden="true">
              –
            </span>
            Never stocked here
          </li>
        </ul>
      )}

      {editing && (
        <div className="mt-4 grid gap-3 border-t border-line pt-4">
          {mode.kind === "adjust" && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div>
                <label htmlFor="adj-reason" className="text-sm font-semibold text-ink">
                  Reason
                </label>
                <input
                  id="adj-reason"
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={mode.type === "damaged" ? "Sole came off on display pair" : mode.type === "correction" ? "Monthly stock count" : "Received from supplier"}
                  className={cn(inputClass, "mt-1.5")}
                />
              </div>
              <div>
                <label htmlFor="adj-ref" className="text-sm font-semibold text-ink">
                  Reference (optional)
                </label>
                <input id="adj-ref" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} placeholder="Invoice or note number" className={cn(inputClass, "mt-1.5")} />
              </div>
            </div>
          )}
          {overdraw && (
            <p role="alert" className="text-sm font-medium text-critical">
              Only {overdraw.current} {overdraw.current === 1 ? "pair" : "pairs"} of {overdraw.v.colour} size {overdraw.v.size} in stock.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-soft" aria-live="polite">
              {mode.kind === "adjust" &&
                (list.length === 0 ? (
                  "No sizes entered yet."
                ) : (
                  <>
                    {list.length} {list.length === 1 ? "size" : "sizes"}, net{" "}
                    <span className={cn("font-semibold tabular-nums", net < 0 ? "text-critical" : "text-forest-800")}>
                      {net > 0 ? "+" : ""}
                      {net}
                    </span>{" "}
                    {Math.abs(net) === 1 ? "pair" : "pairs"}
                  </>
                ))}
            </p>
            <div className="flex gap-2">
              <button type="button" className={secondarySmall} onClick={() => setMode({ kind: "view" })}>
                Cancel
              </button>
              <button
                type="button"
                className={primarySmall}
                disabled={pending || Boolean(overdraw) || (mode.kind === "adjust" && (list.length === 0 || reason.trim().length < 3))}
                onClick={submit}
              >
                {pending && <LatticeLoader className="size-4" />}
                {mode.kind === "threshold" ? "Save alert levels" : pending ? "Saving…" : "Save stock change"}
              </button>
            </div>
          </div>
          {mode.kind === "adjust" && reason.trim().length < 3 && list.length > 0 && <p className="text-xs text-muted">A reason is required for every manual stock change.</p>}
        </div>
      )}
      <Notice result={result} className="mt-4" />
    </section>
  );
}
