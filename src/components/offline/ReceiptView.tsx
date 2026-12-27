"use client";

import { Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/inventory/kit";
import { PaperPreview } from "@/components/receipts/PaperPreview";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import type { CounterDB, LocalSale, Rules } from "@/lib/offline/client/db";
import { cachedDoc, printDoc, provisionalDoc } from "@/lib/offline/client/receipt";
import { renderReceipt } from "@/lib/receipts/html";
import { RECEIPT_FORMATS, RECEIPT_LANGUAGES, type ReceiptFormat, type ReceiptLanguage } from "@/lib/receipts/settings";
import type { SaleView } from "@/lib/sales/queries";
import { useLive } from "./hooks";

export type Shown = { local: LocalSale } | { sale: SaleView };

/** A receipt drawn on this device. Prints through the browser; nothing is sent anywhere. */
export function PrintHere({ rules, shown, format, language, big }: { rules: Rules; shown: Shown; format: ReceiptFormat; language?: ReceiptLanguage; big?: boolean }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const print = async () => {
    setBusy(true);
    setProblem("");
    try {
      await printDoc("local" in shown ? provisionalDoc(shown.local, rules, language) : cachedDoc(shown.sale, rules, language), format, host!);
    } catch (e) {
      setProblem((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <>
      <button type="button" disabled={!host || busy} onClick={print} className={cn(primarySmall, big && "h-12 w-full text-base")}>
        {busy ? <LatticeLoader className="size-4" /> : <Printer className="size-4" aria-hidden="true" />}
        Print
      </button>
      {problem && <Notice result={{ ok: false, message: problem }} />}
      <div ref={setHost} />
    </>
  );
}

export function ReceiptDialog({ db, shown, onClose }: { db: CounterDB; shown: Shown | null; onClose: () => void }) {
  const rules = useLive(() => db.read("rules"), db.name);
  const [format, setFormat] = useState<ReceiptFormat | null>(null);
  const [lang, setLang] = useState<ReceiptLanguage | null>(null);
  const f = format ?? rules?.workspace.shop.receipts.format ?? "80mm";
  const l = lang ?? rules?.workspace.shop.receipts.language ?? "en";
  const html = useMemo(() => (rules && shown ? renderReceipt("local" in shown ? provisionalDoc(shown.local, rules, l) : cachedDoc(shown.sale, rules, l), f) : ""), [rules, shown, f, l]);
  const number = !shown ? "" : "local" in shown ? shown.local.reference : shown.sale.number;
  return (
    <Dialog
      open={Boolean(shown)}
      onClose={onClose}
      title={number}
      description={shown && "local" in shown ? "Provisional bill" : "Copy saved on this device"}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondarySmall}>
            Close
          </button>
          {rules && shown && <PrintHere rules={rules} shown={shown} format={f} language={l} />}
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <select aria-label="Paper" value={f} onChange={(e) => setFormat(e.target.value as ReceiptFormat)} className={inputClass}>
            {RECEIPT_FORMATS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select aria-label="Language" value={l} onChange={(e) => setLang(e.target.value as ReceiptLanguage)} className={inputClass}>
            {RECEIPT_LANGUAGES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        {html && <PaperPreview key={f} srcDoc={html} format={f} title={`Bill ${number}`} className="rounded-2xl bg-canvas p-3" />}
      </div>
    </Dialog>
  );
}
