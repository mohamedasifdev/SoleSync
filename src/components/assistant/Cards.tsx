"use client";

import { AlertTriangle, ArrowUpRight, Eye, PackageSearch } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { Swatch, Thumb } from "@/components/inventory/kit";
import { ReportChart } from "@/components/reports/charts";
import { Metrics, TableView, Warnings } from "@/components/reports/pieces";
import { secondarySmall } from "@/components/workspace/styles";
import type { Block, Insight, ProductItem, StockLine } from "@/lib/ai/types";
import { cn } from "@/lib/cn";
import { formatPaise, sizeSystemLabel } from "@/lib/inventory/constants";

/** Cards under an answer. They draw what the server read from the records; no word of the language model is in them. */

const FEW_METRICS = 6;
const FEW_ROWS = 5;

export function BlockCard({ block }: { block: Block }) {
  if (block.kind === "report") return <ReportCard b={block} />;
  if (block.kind === "products") return <ProductsCard b={block} />;
  if (block.kind === "insights") return <InsightsCard items={block.items} checked={block.checked} asOf={block.asOf} />;
  return <LinksCard items={block.items} />;
}

function Frame({ title, about, href, linkLabel, children }: { title: string; about: ReactNode; href?: string | null; linkLabel?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="@container grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 id={id} className="font-bold text-ink">
            {title}
          </h3>
          <p className="text-sm text-muted">{about}</p>
        </div>
        {href && (
          <Link href={href} className="inline-flex min-h-9 items-center gap-1 rounded-md text-sm font-semibold text-forest-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
            {linkLabel}
            <ArrowUpRight className="size-4" aria-hidden="true" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

const More = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className={cn(secondarySmall, "justify-self-start")}>
    {children}
  </button>
);

function ReportCard({ b }: { b: Extract<Block, { kind: "report" }> }) {
  const [all, setAll] = useState(false);
  const id = useId();
  const [allRows, setAllRows] = useState(false);
  const metrics = all ? b.metrics : b.metrics.slice(0, FEW_METRICS);
  // Oldest first in the report, but here the last days are the ones asked about.
  const byTime = b.table?.columns[0]?.label === "Period";
  const table = b.table && { ...b.table, rows: allRows ? b.table.rows : byTime ? b.table.rows.slice(-FEW_ROWS) : b.table.rows.slice(0, FEW_ROWS) };
  const total = b.table ? (b.table.total ?? b.table.rows.length) : 0;
  // The chart's own title says what the card's already says.
  const chart = b.chart && { ...b.chart, wide: false };
  return (
    <Frame title={b.title} about={`${b.period}, ${b.branch}. Read at ${b.asOf}.${b.compared ? ` Compared with ${b.compared}.` : ""}`} href={b.href} linkLabel="Open the report">
      <Metrics metrics={metrics} narrow />
      {b.metrics.length > metrics.length && <More onClick={() => setAll(true)}>Show {b.metrics.length - metrics.length} more figures</More>}
      {chart && <ReportChart chart={chart} />}
      {table && <TableView table={table} id={`${id}-table`} />}
      {b.table && b.table.rows.length > FEW_ROWS && !allRows && <More onClick={() => setAllRows(true)}>Show {b.table.rows.length} rows</More>}
      {b.table && total > b.table.rows.length && (allRows || b.table.rows.length <= FEW_ROWS) && (
        <p className="text-sm text-muted">
          {b.table.rows.length} of {total.toLocaleString("en-IN")} rows. The report has all of them.
        </p>
      )}
      <Warnings items={b.warnings} />
    </Frame>
  );
}

const pairs = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "pair" : "pairs"}`;

function ProductsCard({ b }: { b: Extract<Block, { kind: "products" }> }) {
  return (
    <Frame title={b.title} about={`${b.note}. Stock at ${b.asOf}.`}>
      <ul className="card divide-y divide-line overflow-hidden">
        {b.items.map((p) => (
          <Product key={p.id} p={p} />
        ))}
      </ul>
      {b.total > b.items.length && (
        <p className="text-sm text-muted">
          {b.items.length} of {b.total.toLocaleString("en-IN")} shown. Add a colour, size or price to narrow it down.
        </p>
      )}
    </Frame>
  );
}

function Product({ p }: { p: ProductItem }) {
  const colours = [...new Set(p.lines.map((l) => l.colour))];
  const onePrice = p.fromPaise === p.toPaise;
  return (
    <li className="grid gap-3 p-4 @lg:p-5">
      <div className="flex items-start gap-3">
        <Thumb url={p.image} alt="" size={56} />
        <div className="min-w-0 flex-1">
          <Link href={p.href} className="font-bold break-words text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
            {p.name}
          </Link>
          <p className="text-sm text-muted">{[`Article ${p.article}`, p.brand, p.category].filter(Boolean).join(", ")}</p>
          <p className="mt-0.5 text-sm">
            <span className="font-semibold text-ink tabular-nums">{onePrice ? formatPaise(p.fromPaise) : `${formatPaise(p.fromPaise)} to ${formatPaise(p.toPaise)}`}</span>
          </p>
        </div>
        <p className="shrink-0 text-right">
          <span className={cn("block text-lg font-bold tabular-nums", p.available ? "text-ink" : "text-critical")}>{p.available.toLocaleString("en-IN")}</span>
          <span className="block text-xs text-muted">{p.available === 1 ? "pair free" : "pairs free"}</span>
        </p>
      </div>
      {colours.map((colour) => {
        const lines = p.lines.filter((l) => l.colour === colour);
        return (
          <div key={colour} className="grid gap-1.5">
            <p className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Swatch hex={lines[0].hex} />
              {colour}
              <span className="font-normal text-muted">{sizeSystemLabel(p.sizeSystem)} sizes</span>
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {lines.map((l) => (
                <Size key={l.id} l={l} price={!onePrice} branches={p.lines.length <= 4} />
              ))}
            </ul>
          </div>
        );
      })}
      {(p.moreLines > 0 || p.held > 0) && (
        <p className="text-sm text-muted">
          {[p.moreLines > 0 && `${p.moreLines} more sizes on the product's page.`, p.held > 0 && `${pairs(p.held)} set aside for offline counters ${p.held === 1 ? "is" : "are"} not counted as free.`].filter(Boolean).join(" ")}
        </p>
      )}
    </li>
  );
}

function Size({ l, price, branches }: { l: StockLine; price: boolean; branches: boolean }) {
  return (
    <li className={cn("rounded-xl px-3 py-1.5 text-sm ring-1", l.available ? "bg-mint-50 ring-mint-200" : "bg-white text-muted ring-line")}>
      <span className="font-bold text-ink">{l.size}</span> <span className="tabular-nums">{l.available ? pairs(l.available) : "none"}</span>
      {price && <span className="block text-xs text-muted tabular-nums">{formatPaise(l.pricePaise)}</span>}
      {branches && l.branches.length > 0 && <span className="block text-xs text-muted">{l.branches.map((b) => `${b.name} ${b.available}`).join(", ")}</span>}
    </li>
  );
}

export function InsightsCard({ items, checked, asOf }: { items: Insight[]; checked: string[]; asOf: string }) {
  return (
    <Frame title="What needs attention" about={`Found by fixed rules in your records at ${asOf}. Nothing is predicted.`}>
      {items.length === 0 ? (
        <div className="card flex items-start gap-3 p-5 text-sm">
          <PackageSearch className="mt-0.5 size-5 shrink-0 text-forest-700" aria-hidden="true" />
          <p className="text-ink-soft">{checked.length ? `Nothing stands out. Checked: ${checked.map((c) => c.toLowerCase()).join(", ")}.` : "There was nothing to check for your role."}</p>
        </div>
      ) : (
        <ul className="card divide-y divide-line">
          {items.map((i) => (
            <li key={i.key} className="p-4 @lg:p-5">
              <div className="flex items-start gap-3">
                <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full", i.tone === "act" ? "bg-warning-soft text-warning" : "bg-mint-100 text-forest-700")}>{i.tone === "act" ? <AlertTriangle className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}</span>
                <div className="min-w-0 flex-1 text-sm">
                  <h4 className="text-base font-bold text-ink">
                    {i.title}
                    <span className="sr-only">{i.tone === "act" ? " (needs action)" : " (worth watching)"}</span>
                  </h4>
                  <p className="mt-0.5 text-ink-soft">{i.data}.</p>
                  <p className="mt-2 text-ink">
                    <span className="font-semibold">What to do:</span> {i.action}
                  </p>
                  <details className="mt-1.5 text-muted">
                    <summary className="cursor-pointer rounded font-medium focus-visible:outline-2 focus-visible:outline-mint-500">Why this is shown</summary>
                    <p className="mt-1">{i.why}</p>
                    <p>Period: {i.period}.</p>
                    <p>{i.limits}</p>
                  </details>
                  <Link href={i.href} className="mt-1 inline-flex min-h-9 items-center gap-1 rounded-md font-semibold text-forest-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                    {i.linkLabel}
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

function LinksCard({ items }: { items: { label: string; note: string; href: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((l) => (
        <li key={l.href}>
          <Link href={l.href} className="card flex items-center gap-3 rounded-2xl px-4 py-3 text-sm hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
            <span>
              <span className="block font-semibold text-ink">{l.label}</span>
              <span className="block text-muted">{l.note}</span>
            </span>
            <ArrowUpRight className="size-4 shrink-0 text-forest-700" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
