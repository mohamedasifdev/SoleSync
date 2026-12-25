import { cn } from "@/lib/cn";
import { formatPaise, sizeSystemLabel } from "@/lib/inventory/constants";
import { payLabel } from "@/lib/sales/constants";
import type { SalesFigures } from "@/lib/sales/queries";

/** How gross sales become net sales, revenue and gross profit, each line following from the ones above. */
export function SalesStatement({ f }: { f: SalesFigures }) {
  const less = (n: number) => (n ? `− ${formatPaise(n)}` : formatPaise(0));
  const p = f.profit;
  return (
    <dl className="text-sm">
      <Line label="Gross sales" note="Goods at selling price" value={formatPaise(f.grossPaise)} />
      <Line label="Discounts" value={less(f.discountPaise)} />
      {f.addedPaise !== 0 && <Line label="GST added and round off" value={f.addedPaise < 0 ? less(-f.addedPaise) : `+ ${formatPaise(f.addedPaise)}`} />}
      <Line label="Returns, exchanges and cancelled bills" value={less(f.returnsPaise)} />
      <Line label="Net sales" note="What customers paid, after refunds" value={formatPaise(f.netPaise)} strong />
      {f.gstPaise !== 0 && <Line label="GST in net sales" value={less(f.gstPaise)} />}
      <Line label="Revenue" note="Net sales without GST" value={formatPaise(f.revenuePaise)} strong />
      {p && (
        <Line
          label="Gross profit"
          note={
            p.pairs === 0
              ? "Revenue less the cost of the goods"
              : p.grossProfitPaise === null
                ? "No cost is recorded for the pairs sold"
                : p.pairsKnown < p.pairs
                  ? `Only the ${p.pairsKnown} of ${p.pairs} pairs with a recorded cost`
                  : p.pairsFromProductPrice
                    ? "Some costs are the product's purchase price"
                    : "Revenue less the cost of the goods"
          }
          value={p.grossProfitPaise === null ? "Not known" : formatPaise(p.grossProfitPaise)}
          strong
        />
      )}
    </dl>
  );
}

function Line({ label, note, value, strong }: { label: string; note?: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-1.5", strong && "border-t border-line")}>
      <dt className={strong ? "font-semibold text-ink" : "text-ink-soft"}>
        {label}
        {note && <span className="block text-xs font-normal text-muted">{note}</span>}
      </dt>
      <dd className={cn("shrink-0 tabular-nums", strong ? "text-base font-bold text-ink" : "text-ink-soft")}>{value}</dd>
    </div>
  );
}

export function MethodList({ methods }: { methods: SalesFigures["methods"] }) {
  if (!methods.length) return <p className="text-sm text-muted">No money taken or refunded.</p>;
  return (
    <ul className="divide-y divide-line text-sm">
      {methods.map((m) => (
        <li key={m.method} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
          <span className="font-medium text-ink">{payLabel(m.method)}</span>
          <span className="text-end tabular-nums">
            <span className="font-semibold text-ink">{formatPaise(m.receivedPaise)}</span>
            {m.refundedPaise > 0 && <span className="block text-xs text-muted">{formatPaise(m.refundedPaise)} refunded</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Best sellers by pairs, after returns. The bar repeats the number, so it is decorative. */
export function RankList({ rows, sizes, money = true }: { rows: SalesFigures["topProducts"]; sizes?: boolean; money?: boolean }) {
  if (!rows.length) return <p className="text-sm text-muted">Nothing sold in this period.</p>;
  const most = rows[0].pairs;
  return (
    <ol className="space-y-2.5 text-sm">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-medium text-ink">
              {sizes && r.sub ? `${sizeSystemLabel(r.sub)} ${r.label}` : r.label}
              {!sizes && r.sub && <span className="font-normal text-muted">, {r.sub}</span>}
            </span>
            <span className="shrink-0 text-ink tabular-nums">
              {r.pairs} {r.pairs === 1 ? "pair" : "pairs"}
              {money && <span className="text-muted">, {formatPaise(r.paise)}</span>}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-mint-100" aria-hidden="true">
            <div className="h-full rounded-full bg-chart" style={{ width: `${(r.pairs / most) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}
