"use client";

import { Barcode } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { generateBarcodesAction, registerTypedAction, type BarcodeResult } from "@/app/actions/barcodes";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, SelectInput, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { countFormat } from "@/lib/inventory/constants";

/** Gives a shop barcode to every item without one, a batch at a time, so it can be watched, stopped and continued. */
export function GenerateMissing({ slug, missing, categories, brands }: { slug: string; missing: number; categories: { value: string; label: string }[]; brands: { value: string; label: string }[] }) {
  const router = useRouter();
  const [category, setCategory] = useState("");
  const [brand, setBrand] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const stop = useRef(false);

  async function run() {
    stop.current = false;
    setResult(null);
    setProgress({ done: 0, total: 0 });
    let done = 0;
    try {
      for (;;) {
        const r = await generateBarcodesAction(slug, { category, brand });
        if (!r.ok) {
          setResult({ ok: false, message: `${done ? `${countFormat.format(done)} created. ` : ""}${r.message}` });
          break;
        }
        done += r.done ?? 0;
        setProgress({ done, total: done + (r.remaining ?? 0) });
        if (!r.remaining) {
          let linked = 0;
          let conflicts = 0;
          // Manufacturer barcodes typed before this page existed are entered too, so scanning finds them.
          for (let after: string | null = null, more = !category && !brand; more && !stop.current; ) {
            const t: BarcodeResult = await registerTypedAction(slug, after);
            if (!t.ok) break;
            linked += t.done ?? 0;
            conflicts += t.conflicts ?? 0;
            after = t.after ?? null;
            more = Boolean(after);
          }
          const parts = [done ? `${countFormat.format(done)} ${done === 1 ? "barcode" : "barcodes"} created.` : "Every item already has a shop barcode."];
          if (linked) parts.push(`${countFormat.format(linked)} manufacturer ${linked === 1 ? "barcode" : "barcodes"} linked.`);
          if (conflicts) parts.push(`${countFormat.format(conflicts)} ${conflicts === 1 ? "is" : "are"} used on more than one item: see Barcode conflicts.`);
          setResult({ ok: true, message: parts.join(" ") });
          break;
        }
        if (stop.current) {
          setResult({ ok: true, message: `Stopped. ${countFormat.format(done)} created, ${countFormat.format(r.remaining)} still without one.` });
          break;
        }
      }
    } catch {
      setResult({ ok: false, message: `We couldn't reach the server. ${countFormat.format(done)} created so far; start again to continue.` });
    }
    setProgress(null);
    router.refresh();
  }

  const pct = progress?.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <section aria-labelledby="generate-title" className="card p-5 sm:p-6">
      <h2 id="generate-title" className="text-base font-bold text-ink">
        Create missing barcodes
      </h2>
      <p className="mt-1 text-sm text-muted">{missing ? `${countFormat.format(missing)} ${missing === 1 ? "item has" : "items have"} no shop barcode. New products get one by themselves.` : "Every item has a shop barcode. New products get one by themselves."} Barcodes in use never change.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <SelectInput label="Category" value={category} disabled={Boolean(progress)} onChange={(e) => setCategory(e.target.value)} options={[{ value: "", label: "All categories" }, ...categories]} />
        <SelectInput label="Brand" value={brand} disabled={Boolean(progress)} onChange={(e) => setBrand(e.target.value)} options={[{ value: "", label: "All brands" }, ...brands]} />
      </div>
      {progress ? (
        <div className="mt-4">
          <div role="progressbar" aria-label="Creating barcodes" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2.5 overflow-hidden rounded-full bg-mint-100">
            <div className="h-full origin-left rounded-full bg-mint-500 transition-transform" style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 text-sm text-ink-soft">
            <span className="flex items-center gap-2 tabular-nums" role="status">
              <LatticeLoader className="size-4" />
              {progress.total ? `${countFormat.format(progress.done)} of ${countFormat.format(progress.total)}` : "Starting"}
            </span>
            <button type="button" className={secondarySmall} onClick={() => (stop.current = true)}>
              Stop
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={run} className={cn(primarySmall, "mt-4 h-11 px-5")}>
          <Barcode className="size-4" aria-hidden="true" />
          {category || brand ? "Create for these" : "Create missing barcodes"}
        </button>
      )}
      <Notice result={result} className="mt-3" />
    </section>
  );
}
