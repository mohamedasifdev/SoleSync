"use client";

import { Bookmark, ChevronDown, Download, Pencil, Printer, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { deleteReportAction, renameReportAction, saveAnalyticsAction, saveReportAction, type ReportResult } from "@/app/actions/reports";
import { Dialog } from "@/components/inventory/kit";
import { SubmitButton } from "@/components/purchases/controls";
import { printFrame, saveFile, usesOwnTab } from "@/components/receipts/print";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice } from "@/components/workspace/ui";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import type { AnalyticsSettings } from "@/lib/reports/settings";

const LOST = "We couldn't reach the server. Check your connection and try again.";

function useAction(onDone?: (r: ReportResult) => void) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ReportResult | null>(null);
  const run = (action: () => Promise<ReportResult>) =>
    start(async () => {
      try {
        const r = await action();
        setResult(r);
        if (r.ok) onDone?.(r);
      } catch {
        setResult({ ok: false, message: LOST });
      }
    });
  return { pending, result, run, clear: () => setResult(null) };
}

const FILES = [
  { format: "xlsx", label: "Excel", detail: "Numbers and dates ready to work with" },
  { format: "csv", label: "CSV", detail: "Plain table for any program" },
  { format: "pdf", label: "PDF", detail: "To keep or send" },
] as const;

/** Files and printing. Each one is made fresh on the server from the filters in the address. */
export function ExportMenu({ slug, report, query }: { slug: string; report: string; query: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const url = (format: string, more = "") => `/api/w/${slug}/reports/${report}/${format}?${query}${more}`;

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  async function download(format: string) {
    setOpen(false);
    setProblem("");
    setBusy(format);
    try {
      const res = await fetch(url(format), { cache: "no-store" });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "The file could not be made. Try again.");
      const name = /filename="([\w.-]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `${report}.${format}`;
      saveFile(new File([await res.blob()], name, { type: res.headers.get("Content-Type") ?? "" }));
    } catch (e) {
      setProblem(e instanceof TypeError ? LOST : (e as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function print() {
    setOpen(false);
    setProblem("");
    if (usesOwnTab()) {
      if (!window.open(url("print", "&own=1&auto=1"), "_blank")) setProblem("The browser blocked the print page. Allow pop-ups for SoleSync, then try again.");
      return;
    }
    setBusy("print");
    try {
      await printFrame(url("print"), "Report to print", host.current!);
    } catch (e) {
      setProblem(e instanceof TypeError ? LOST : (e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const item = "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start text-sm hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500";
  return (
    <div ref={box} className="relative" onKeyDown={(e) => e.key === "Escape" && open && (setOpen(false), button.current?.focus())}>
      <button ref={button} type="button" aria-expanded={open} disabled={Boolean(busy)} onClick={() => setOpen(!open)} className={secondarySmall}>
        {busy ? <LatticeLoader className="size-4" /> : <Download className="size-4" aria-hidden="true" />}
        {busy === "print" ? "Preparing" : busy ? "Making the file" : "Export or print"}
        <ChevronDown className="size-4" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute -start-20 z-30 mt-2 w-72 rounded-2xl bg-white p-2 shadow-lift ring-1 ring-line sm:start-auto sm:end-0">
          {FILES.map((f) => (
            <button key={f.format} type="button" onClick={() => download(f.format)} className={item}>
              <Download className="size-4 shrink-0 text-forest-800" aria-hidden="true" />
              <span>
                <span className="block font-semibold text-ink">{f.label}</span>
                <span className="block text-xs text-muted">{f.detail}</span>
              </span>
            </button>
          ))}
          <button type="button" onClick={print} className={cn(item, "mt-1")}>
            <Printer className="size-4 shrink-0 text-forest-800" aria-hidden="true" />
            <span className="font-semibold text-ink">Print</span>
          </button>
        </div>
      )}
      <div ref={host} />
      <Dialog open={Boolean(problem)} onClose={() => setProblem("")} title="That did not work" size="sm" footer={<button type="button" onClick={() => setProblem("")} className={primarySmall}>Close</button>}>
        <p className="text-sm text-ink-soft">{problem}</p>
      </Dialog>
    </div>
  );
}

/** Keeps the present filters under a name, or changes the saved report that is open. */
export function SaveReport({ slug, report, filters, saved }: { slug: string; report: string; filters: Record<string, string>; saved: { id: string; name: string } | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [asNew, setAsNew] = useState(false);
  const { pending, result, run, clear } = useAction((r) => {
    setOpen(false);
    router.replace(`/w/${slug}/reports/${report}?${new URLSearchParams({ ...filters, saved: r.id! })}`, { scroll: false });
  });
  const replacing = saved && !asNew;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          clear();
          setName(saved?.name ?? "");
          setAsNew(false);
          setOpen(true);
        }}
        className={secondarySmall}
      >
        <Bookmark className={cn("size-4", saved && "fill-current")} aria-hidden="true" />
        {saved ? "Saved" : "Save"}
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={replacing ? "Change this saved report" : "Save this report"}
        description="Keeps the report, view and filters. The figures are worked out afresh each time you open it."
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={secondarySmall}>
              Cancel
            </button>
            <SubmitButton type="button" pending={pending} onClick={() => run(() => saveReportAction(slug, { id: replacing ? saved.id : "", name, report, filters }))} className="h-9">
              {replacing ? "Save changes" : "Save"}
            </SubmitButton>
          </>
        }
      >
        <label className="block text-sm font-semibold text-ink">
          Name
          <input data-autofocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Main branch, this month" className={cn(inputClass, "mt-1.5 font-normal")} />
        </label>
        {saved && (
          <label className="mt-4 flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={asNew} onChange={(e) => setAsNew(e.target.checked)} className="size-4 accent-forest-900" />
            Keep the old one and save a new report
          </label>
        )}
        {result && !result.ok && <Notice result={result} className="mt-4" />}
      </Dialog>
    </>
  );
}

export function SavedActions({ slug, id, name }: { slug: string; id: string; name: string }) {
  const [open, setOpen] = useState<"" | "rename" | "delete">("");
  const [text, setText] = useState(name);
  const { pending, result, run, clear } = useAction(() => setOpen(""));
  const icon = "inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-mint-50 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500";
  const show = (what: "rename" | "delete") => {
    clear();
    setText(name);
    setOpen(what);
  };
  return (
    <span className="flex shrink-0">
      <button type="button" onClick={() => show("rename")} aria-label={`Rename ${name}`} className={icon}>
        <Pencil className="size-4" aria-hidden="true" />
      </button>
      <button type="button" onClick={() => show("delete")} aria-label={`Delete ${name}`} className={cn(icon, "hover:text-critical")}>
        <Trash2 className="size-4" aria-hidden="true" />
      </button>
      <Dialog
        open={open !== ""}
        onClose={() => setOpen("")}
        title={open === "rename" ? "Rename saved report" : `Delete ${name}?`}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setOpen("")} className={secondarySmall}>
              Cancel
            </button>
            <SubmitButton type="button" pending={pending} onClick={() => run(() => (open === "rename" ? renameReportAction(slug, { id, name: text }) : deleteReportAction(slug, id)))} className="h-9">
              {open === "rename" ? "Rename" : "Delete"}
            </SubmitButton>
          </>
        }
      >
        {open === "rename" ? (
          <label className="block text-sm font-semibold text-ink">
            Name
            <input data-autofocus value={text} maxLength={60} onChange={(e) => setText(e.target.value)} className={cn(inputClass, "mt-1.5 font-normal")} />
          </label>
        ) : (
          <p className="text-sm text-ink-soft">Only the saved filters are deleted. Your sales, stock and other records stay as they are.</p>
        )}
        {result && !result.ok && <Notice result={result} className="mt-4" />}
      </Dialog>
    </span>
  );
}

const RULES: { title: string; fields: { key: keyof AnalyticsSettings; label: string; unit: string }[] }[] = [
  {
    title: "How fast a product sells",
    fields: [
      { key: "fastPairs", label: "Fast: at least this many sold in 30 days", unit: "pairs" },
      { key: "slowPairs", label: "Slow: fewer than this many sold in 30 days", unit: "pairs" },
      { key: "newDays", label: "Call a product new for its first", unit: "days" },
    ],
  },
  {
    title: "Stock that waits",
    fields: [
      { key: "idleDays", label: "Not moving: no sale for", unit: "days" },
      { key: "deadDays", label: "Dead stock: no sale for", unit: "days" },
      { key: "overstockDays", label: "Too much: stock that would last over", unit: "days" },
      { key: "overstockPairs", label: "Too much: and at least this many in stock", unit: "pairs" },
    ],
  },
  { title: "Size exchanges", fields: [{ key: "minSample", label: "Mention a size pattern after at least", unit: "pairs" }] },
];

export function StockRules({ slug, settings }: { slug: string; settings: AnalyticsSettings }) {
  const [values, setValues] = useState(() => Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v)])) as Record<keyof AnalyticsSettings, string>);
  const { pending, result, run } = useAction();
  return (
    <form
      className="card mt-6 max-w-2xl p-5 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveAnalyticsAction(slug, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim() === "" ? NaN : Number(v)]))));
      }}
    >
      {RULES.map((g) => (
        <fieldset key={g.title} className="border-b border-line pb-5 not-first:pt-5 last-of-type:border-0">
          <legend className="float-start mb-3 text-base font-bold text-ink">{g.title}</legend>
          <div className="clear-both grid gap-3">
            {g.fields.map((f) => {
              const error = result && !result.ok ? result.fieldErrors?.[f.key] : undefined;
              return (
                <div key={f.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 text-sm">
                  <label htmlFor={f.key} className="text-ink">
                    {f.label}
                  </label>
                  <span className="flex items-center gap-2 text-muted">
                    <input id={f.key} inputMode="numeric" value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} aria-invalid={Boolean(error)} aria-describedby={error ? `${f.key}-error` : undefined} className={cn(inputClass, "h-10 w-20! text-end tabular-nums")} />
                    <span className="w-9">{f.unit}</span>
                  </span>
                  {error && (
                    <p id={`${f.key}-error`} className="col-span-2 mt-1 text-end text-critical">
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      {result && <Notice result={result} className="mb-4" />}
      <div className="flex items-center gap-3">
        <SubmitButton pending={pending}>Save rules</SubmitButton>
        <Link href={`/w/${slug}/reports/ageing`} className="text-sm font-semibold text-forest-800 hover:underline">
          See the stock report
        </Link>
      </div>
    </form>
  );
}
