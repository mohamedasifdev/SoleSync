"use client";

import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Info, RotateCcw, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { previewImportAction, runImportAction } from "@/app/actions/inventory";
import { primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { countFormat } from "@/lib/inventory/constants";
import type { ImportIssue, ImportPreview } from "@/lib/inventory/importer";
import { LatticeLoader } from "@/components/ui/LatticeLoader";

type Step = { kind: "choose" } | { kind: "preview"; preview: ImportPreview } | { kind: "done"; message: string; already: boolean };

/**
 * CSV import in three steps: choose a file, review the check (nothing is
 * saved yet), import. A file with any error is refused as a whole.
 */
export function ImportWizard({ slug }: { slug: string }) {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runErrors, setRunErrors] = useState<ImportIssue[] | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const form = (f: File) => {
    const fd = new FormData();
    fd.append("file", f);
    return fd;
  };

  function check(f: File) {
    setFile(f);
    setError(null);
    setRunErrors(null);
    start(async () => {
      try {
        const r = await previewImportAction(slug, form(f));
        if (!r.ok) return setError(r.message);
        setStep({ kind: "preview", preview: r.preview });
      } catch {
        setError("We couldn't reach the server. Check your connection and try again.");
      }
    });
  }

  function run() {
    if (!file) return;
    start(async () => {
      try {
        const r = await runImportAction(slug, form(file));
        if (!r.ok) {
          setError(r.message);
          setRunErrors(r.errors ?? null);
          return;
        }
        setStep({ kind: "done", message: r.message, already: Boolean(r.already) });
      } catch {
        setError("The connection dropped during the import. Import the same file again: it continues where it stopped and adds nothing twice.");
      }
    });
  }

  const reset = () => {
    setStep({ kind: "choose" });
    setFile(null);
    setError(null);
    setRunErrors(null);
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
        {step.kind === "choose" && (
          <section className="card p-5 sm:p-6" aria-labelledby="choose-title">
            <h2 id="choose-title" className="text-base font-bold text-ink">
              Choose a CSV file
            </h2>
            <p className="mt-1 text-sm text-muted">One row per size and colour (and per branch for opening stock). The file is checked first; nothing is saved until you confirm.</p>
            <button
              type="button"
              disabled={pending}
              onClick={() => input.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files[0];
                if (f) check(f);
              }}
              className="mt-4 flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-mint-300 bg-mint-50/50 px-6 py-12 text-center transition-colors hover:border-forest-600 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500"
            >
              {pending ? <LatticeLoader className="size-7 text-forest-800" /> : <Upload className="size-7 text-forest-800" aria-hidden="true" />}
              <span className="font-semibold text-ink">{pending ? `Checking ${file?.name ?? "file"}…` : "Choose or drop a .csv file"}</span>
              <span className="text-xs text-muted">Up to 2 MB and 5,000 rows</span>
            </button>
            <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-label="CSV file" onChange={(e) => (e.target.files?.[0] && check(e.target.files[0]), (e.target.value = ""))} />
            {error && <ErrorBox message={error} />}
          </section>
        )}

        {step.kind === "preview" && <Preview preview={step.preview} pending={pending} error={error} runErrors={runErrors} onRun={run} onReset={reset} />}

        {step.kind === "done" && (
          <section className="card p-6 text-center sm:p-8" role="status">
            <CheckCircle2 className="mx-auto size-10 text-forest-700" aria-hidden="true" />
            <h2 className="mt-3 text-lg font-bold text-ink">{step.already ? "Already imported" : "Import complete"}</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-ink-soft">{step.message}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link href={`/w/${slug}/products`} className={primarySmall}>
                View products
              </Link>
              <button type="button" onClick={reset} className={secondarySmall}>
                Import another file
              </button>
            </div>
          </section>
        )}
      </div>

      <aside className="card h-max p-5 text-sm" aria-labelledby="howto-title">
        <h2 id="howto-title" className="font-bold text-ink">
          How the file works
        </h2>
        <a href={`/api/w/${slug}/inventory/template`} download className={cn(secondarySmall, "mt-3 w-full")}>
          <Download className="size-4" aria-hidden="true" />
          Download template
        </a>
        <ul className="mt-4 space-y-2.5 text-ink-soft">
          <li>
            Rows with the same <b className="text-ink">article_number</b> make one product; each row adds a size and colour.
          </li>
          <li>Prices are in rupees. The selling price cannot be above the MRP.</li>
          <li>
            <b className="text-ink">size_system</b>: uk, eu, us, kids, custom or free. <b className="text-ink">gender</b>: men, women, kids or unisex.
          </li>
          <li>
            For opening stock, give <b className="text-ink">branch_code</b> (shown on the Branches page) and <b className="text-ink">opening_stock</b> in pairs. Repeat a size on another row for another branch.
          </li>
          <li>Brands and categories that do not exist yet are created.</li>
          <li>Articles that already exist are not changed; remove those rows.</li>
          <li>Importing the same file twice never adds stock twice.</li>
        </ul>
      </aside>
    </div>
  );
}

function Preview({ preview, pending, error, runErrors, onRun, onReset }: { preview: ImportPreview; pending: boolean; error: string | null; runErrors: ImportIssue[] | null; onRun: () => void; onReset: () => void }) {
  const errors = runErrors ?? preview.errors;
  return (
    <section className="card min-w-0 overflow-hidden" aria-labelledby="preview-title">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5 sm:p-6">
        <div className="min-w-0">
          <h2 id="preview-title" className="flex items-center gap-2 text-base font-bold text-ink">
            <FileSpreadsheet className="size-5 text-forest-800" aria-hidden="true" />
            <span className="truncate">{preview.fileName}</span>
          </h2>
          <p className="mt-1 text-sm text-muted">
            {countFormat.format(preview.rowCount)} rows checked. Nothing has been saved yet.
          </p>
        </div>
        <button type="button" onClick={onReset} className={secondarySmall}>
          <RotateCcw className="size-4" aria-hidden="true" />
          Choose another file
        </button>
      </div>

      {preview.alreadyImported ? (
        <div className="mx-5 mb-5 rounded-2xl bg-mint-50 p-4 text-sm text-ink-soft ring-1 ring-line sm:mx-6">
          <p className="font-semibold text-ink">This exact file was imported on {new Date(preview.alreadyImported.at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}.</p>
          <p className="mt-1">
            It added {preview.alreadyImported.summary.productsCreated} products and {preview.alreadyImported.summary.pairsAdded} pairs. Importing it again would add nothing.
          </p>
        </div>
      ) : (
        <dl className="grid grid-cols-3 divide-x divide-line border-y border-line">
          <Total label="Products" value={preview.totals.products} />
          <Total label="Sizes and colours" value={preview.totals.variants} />
          <Total label="Pairs of opening stock" value={preview.totals.pairs} />
        </dl>
      )}

      {(preview.newBrands.length > 0 || preview.newCategories.length > 0 || preview.warnings.length > 0) && (
        <div className="space-y-1.5 px-5 pt-4 text-sm text-ink-soft sm:px-6">
          {preview.newBrands.length > 0 && (
            <p className="flex gap-2">
              <Info className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
              New brands to be created: {preview.newBrands.join(", ")}.
            </p>
          )}
          {preview.newCategories.length > 0 && (
            <p className="flex gap-2">
              <Info className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
              New categories to be created: {preview.newCategories.join(", ")}.
            </p>
          )}
          {preview.warnings.map((w) => (
            <p key={w} className="flex gap-2 text-warning">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {w}
            </p>
          ))}
        </div>
      )}

      {errors.length > 0 && (
        <div className="px-5 pt-4 sm:px-6">
          <p role="alert" className="flex items-center gap-2 font-semibold text-critical">
            <AlertCircle className="size-4" aria-hidden="true" />
            {errors.length >= 200 ? "200 or more" : errors.length} {errors.length === 1 ? "problem" : "problems"} to fix. Nothing will be imported until the file has none.
          </p>
          <div className="mt-3 max-h-80 overflow-auto rounded-xl ring-1 ring-line">
            <table className="w-full text-sm">
              <caption className="sr-only">Problems by row</caption>
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Row
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Column
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Problem
                  </th>
                </tr>
              </thead>
              <tbody>
                {errors.map((e, i) => (
                  <tr key={i} className="border-b border-line/60 last:border-0">
                    <td className="px-3 py-2 font-semibold text-ink tabular-nums">{e.row}</td>
                    <td className="px-3 py-2 font-mono text-xs text-ink-soft">{e.column || "—"}</td>
                    <td className="px-3 py-2 text-ink-soft">{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {errors.length === 0 && !preview.alreadyImported && preview.products.length > 0 && (
        <div className="px-5 pt-4 sm:px-6">
          <h3 className="text-sm font-semibold text-ink">Products to be created</h3>
          <div className="mt-2 max-h-80 overflow-auto rounded-xl ring-1 ring-line">
            <table className="w-full text-sm">
              <caption className="sr-only">Products in the file</caption>
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Article
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Items
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Pairs
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Branches
                  </th>
                </tr>
              </thead>
              <tbody>
                {preview.products.map((p) => (
                  <tr key={p.articleNumber} className="border-b border-line/60 last:border-0">
                    <td className="px-3 py-2 font-semibold text-ink">{p.articleNumber}</td>
                    <td className="px-3 py-2 text-ink-soft">{p.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.variants}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.pairs}</td>
                    <td className="px-3 py-2 text-ink-soft">{p.branches.join(", ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error && (
        <div className="px-5 sm:px-6">
          <ErrorBox message={error} />
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-mint-50/50 px-5 py-3 sm:px-6">
        <button type="button" onClick={onReset} className={secondarySmall}>
          Cancel
        </button>
        <button type="button" onClick={onRun} disabled={!preview.ok || pending || errors.length > 0} className={primarySmall}>
          {pending && <LatticeLoader className="size-4" />}
          {pending ? "Importing…" : `Import ${preview.totals.products} ${preview.totals.products === 1 ? "product" : "products"}`}
        </button>
      </div>
    </section>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <div className="p-4 sm:px-6">
      <dt className="text-xs text-muted sm:text-sm">{label}</dt>
      <dd className="mt-1 text-xl font-bold text-ink tabular-nums">{countFormat.format(value)}</dd>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-critical-soft px-3 py-2 text-sm text-critical">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}
