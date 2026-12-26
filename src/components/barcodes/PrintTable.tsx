import { Printer } from "lucide-react";
import Link from "next/link";
import { countFormat } from "@/lib/inventory/constants";
import type { PrintRow } from "@/lib/labels/jobs";

export function PrintTable({ rows, slug, timeZone }: { rows: PrintRow[]; slug: string; timeZone: string }) {
  if (rows.length === 0) return <p className="border-t border-line px-5 py-8 text-center text-sm text-muted sm:px-6">No labels have been printed yet.</p>;
  const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
  return (
    <ul className="divide-y divide-line border-t border-line">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm sm:px-6">
          <div className="min-w-0 flex-1 basis-56">
            <p className="font-semibold text-ink">
              {countFormat.format(r.labels)} {r.labels === 1 ? "label" : "labels"} <span className="font-normal text-ink-soft">for {r.source || "chosen items"}</span>
            </p>
            <p className="text-muted">
              {[r.template, r.size, r.paper, `${countFormat.format(r.pages)} ${r.pages === 1 ? "page" : "pages"}`].filter(Boolean).join(", ")}
            </p>
          </div>
          <div className="basis-44 text-muted">
            <p>
              <time dateTime={r.at}>{when(r.at)}</time>
              {r.by && `, ${r.by}`}
            </p>
            <p>{[r.branch, r.printed ? `sent to print ${r.printed} ${r.printed === 1 ? "time" : "times"}` : "", r.pdfs ? "PDF" : ""].filter(Boolean).join(", ")}</p>
          </div>
          <Link href={`/w/${slug}/barcodes/print?job=${r.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 font-semibold text-forest-800 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
            <Printer className="size-4" aria-hidden="true" />
            Print again
          </Link>
        </li>
      ))}
    </ul>
  );
}
