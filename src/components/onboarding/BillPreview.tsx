import { LogoMark } from "@/components/ui/Logo";
import { cn } from "@/lib/cn";
import { DEFAULT_ACCENT, readableOn } from "@/lib/shop/branding";
import { ShopLogo } from "./ShopLogo";

export type BillPreviewData = {
  displayName: string;
  accentColor: string;
  logoUrl: string | null;
  addressLine: string;
  mobile: string;
  gstin: string;
};

/**
 * How the shop's branding will read at the top of a printed bill. A preview
 * only: billing itself arrives in a later phase.
 */
export function BillPreview({ data, className }: { data: BillPreviewData; className?: string }) {
  const accent = data.accentColor || DEFAULT_ACCENT;
  const name = data.displayName.trim() || "Your shop name";
  return (
    <figure className={cn("mx-auto w-full max-w-sm", className)} aria-label="Bill header preview">
      <div className="relative overflow-hidden rounded-2xl bg-white font-mono text-[13px] text-ink shadow-[var(--shadow-lift)] ring-1 ring-line">
        <div className="h-1.5" style={{ backgroundColor: accent }} />
        <div className="flex flex-col items-center px-6 pt-6 pb-4 text-center">
          <ShopLogo name={name} logoUrl={data.logoUrl} accent={accent} size="lg" />
          <p className="mt-3 font-sans text-lg leading-tight font-bold break-words" style={{ color: readableOn(accent) === "#ffffff" ? accent : undefined }}>
            {name}
          </p>
          {data.addressLine && <p className="mt-1 text-xs leading-snug text-ink-soft">{data.addressLine}</p>}
          <p className="mt-1 text-xs text-ink-soft">
            {data.mobile && <span>Ph {data.mobile}</span>}
            {data.mobile && data.gstin && <span aria-hidden="true"> · </span>}
            {data.gstin && <span>GSTIN {data.gstin}</span>}
          </p>
        </div>
        <div className="border-t border-dashed border-ink/25 px-6 py-3 text-xs">
          <div className="flex justify-between text-muted">
            <span>Bill No. 0001</span>
            <span>Today</span>
          </div>
          <div className="mt-3 space-y-2" aria-hidden="true">
            <div className="flex justify-between gap-6">
              <span className="h-2 flex-1 rounded bg-ink/10" />
              <span className="h-2 w-12 rounded bg-ink/10" />
            </div>
            <div className="flex justify-between gap-6">
              <span className="h-2 w-2/3 rounded bg-ink/10" />
              <span className="h-2 w-12 rounded bg-ink/10" />
            </div>
          </div>
        </div>
        <div className="flex items-center justify-center gap-1.5 border-t border-dashed border-ink/25 py-2.5 font-sans text-[11px] text-muted">
          Powered by <LogoMark className="h-3.5!" />
          <span className="font-bold tracking-tight text-ink">
            Sole<span className="text-mint-600">Sync</span>
          </span>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-muted">Preview of your bill header</figcaption>
    </figure>
  );
}
