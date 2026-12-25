"use client";

import { Printer } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/inventory/kit";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { PaperPreview } from "./PaperPreview";
import { ReceiptActions, type ReceiptDefaults } from "./ReceiptActions";
import { receiptUrl, type ReceiptTarget } from "./print";

/** Opens a saved bill or return for reprinting and sharing, with a preview of what the customer gets. */
export function ReceiptDialog({ target, number, defaults, label = "Print or share", tone = "secondary", compact }: { target: ReceiptTarget; number: string; defaults: ReceiptDefaults; label?: string; tone?: "primary" | "secondary"; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [paper, setPaper] = useState({ format: defaults.format, lang: defaults.language });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPaper({ format: defaults.format, lang: defaults.language });
          setOpen(true);
        }}
        aria-label={compact ? `${label} ${number}` : undefined}
        title={compact ? label : undefined}
        className={compact ? "inline-flex size-11 items-center justify-center rounded-full text-forest-800 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500 md:-my-3" : tone === "primary" ? primarySmall : secondarySmall}
      >
        <Printer className="size-4" aria-hidden="true" />
        {!compact && label}
      </button>
      {/* Lists align their last column to the end, which the dialog would inherit. */}
      <div className="text-start">
      <Dialog open={open} onClose={() => setOpen(false)} title={number} description="Printing or sharing again never changes the bill or its number." size="xl">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="md:order-last">
            <ReceiptActions target={target} defaults={defaults} onPaper={setPaper} />
          </div>
          <div className={cn("rounded-2xl bg-canvas p-4 md:max-h-[36rem] md:overflow-y-auto")}>
            <PaperPreview key={`${paper.format}-${paper.lang}`} src={receiptUrl(target, "print", { format: paper.format, lang: paper.lang })} format={paper.format} title={`Preview of ${number}`} />
          </div>
        </div>
      </Dialog>
      </div>
    </>
  );
}
