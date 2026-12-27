"use client";

import { CloudOff, Eye, PauseCircle, ServerOff } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/inventory/kit";
import { pairs, type CounterCart } from "@/components/sales/cart";
import { secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { isDown } from "@/lib/offline/client/connection";
import type { CounterDB } from "@/lib/offline/client/db";
import { statusText } from "@/lib/offline/client/view";
import type { ReceiptFormat, ReceiptLanguage } from "@/lib/receipts/settings";
import { timeOnly, useLive } from "./hooks";
import { PrintHere, ReceiptDialog } from "./ReceiptView";
import type { Billing } from "./useBilling";

/** Above the counter: what is different while there is no internet, and bills held on this device. */
export function OfflineNotice({ billing: b, only, onKept }: { billing: Billing; only: boolean; onKept: () => void }) {
  const kept = useLive(async () => (await b.db?.held.count()) ?? 0, b.db?.name ?? "") ?? 0;
  const down = isDown(b.network);
  const view = b.view;
  const other = view?.settings?.methods.some((m) => m !== "cash");
  const keptButton = kept > 0 && (
    <button type="button" onClick={onKept} className={cn(secondarySmall, "shrink-0")}>
      <PauseCircle className="size-4" aria-hidden="true" />
      Held on this device ({kept})
    </button>
  );
  if (b.offline && view?.state === "ready") {
    return (
      <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-ink">
        <p className="flex min-w-0 items-start gap-2.5">
          {b.network === "server" ? <ServerOff className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" /> : <CloudOff className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />}
          <span>
            <span className="font-semibold">
              {!down && only ? "You are billing on this device." : `${b.network === "server" ? "SoleSync cannot be reached." : "You are offline."} ${other ? "Billing" : "Cash billing"} is available.`}
            </span>{" "}
            <span className="text-ink-soft">Sizes show the pairs this counter may sell offline, as of {timeOnly(view.stockAt)}.</span>
          </span>
        </p>
        {keptButton}
      </div>
    );
  }
  if (view && (b.offline || down) && view.reason) {
    return (
      <p role="alert" className="mt-4 rounded-2xl bg-critical-soft px-4 py-3 text-sm font-semibold text-ink">
        {view.reason}
      </p>
    );
  }
  return keptButton ? <div className="mt-4 flex justify-end">{keptButton}</div> : null;
}

/** Bills held on this device only. */
export function KeptBills({ billing, busy, onClose, onOpen }: { billing: Billing; /** Another bill is on screen. */ busy: boolean; onClose: () => void; onOpen: (cart: CounterCart) => void }) {
  const db = billing.db!;
  const list = useLive(() => db.held.orderBy("at").reverse().toArray(), db.name);
  return (
    <Dialog open onClose={onClose} title="Held on this device" description="Only this device has these bills. They do not keep stock aside." size="sm">
      {busy && <p className="mb-3 rounded-xl bg-warning-soft px-3 py-2 text-sm text-ink">Finish or hold the bill on screen before opening another.</p>}
      {list?.length === 0 && <p className="text-sm text-muted">No bill is held on this device.</p>}
      <ul className="divide-y divide-line">
        {list?.map((h) => (
          <li key={h.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0 text-sm">
              <p className="truncate font-semibold text-ink">{h.label || h.cart.customer?.name || "No name"}</p>
              <p className="text-muted">
                {pairs(h.pairs)}, {formatPaise(h.totalPaise)}, {timeOnly(h.at)}
              </p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button type="button" onClick={() => void db.held.delete(h.id)} className={cn(secondarySmall, "text-critical")} aria-label={`Delete held bill ${h.label}`}>
                Delete
              </button>
              <button
                type="button"
                disabled={busy}
                className={secondarySmall}
                onClick={async () => {
                  // Taken off the list as it goes on screen, where it is saved again at once.
                  await db.held.delete(h.id);
                  onOpen(h.cart);
                }}
              >
                Open
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** After an offline sale: where it is now, and its provisional receipt. */
export function SavedHere({ db, operationId, format, language }: { db: CounterDB; operationId: string; format: ReceiptFormat; language: ReceiptLanguage }) {
  const sale = useLive(() => db.sales.get(operationId), `${db.name}:${operationId}`);
  const rules = useLive(() => db.read("rules"), db.name);
  const [open, setOpen] = useState(false);
  if (!sale || !rules) return null;
  const s = statusText(sale);
  return (
    <div className="grid gap-3">
      <p role="status" className={cn("rounded-xl px-3 py-2 text-sm", sale.status === "synced" ? "bg-mint-100 text-forest-800" : s.tone === "bad" ? "bg-critical-soft text-ink" : "bg-warning-soft text-ink")}>
        {sale.status === "synced" ? (
          <>
            Synchronized. The final bill is <strong>{sale.saleNumber}</strong>.
          </>
        ) : s.tone === "bad" ? (
          `${s.label}. The sale is safe on this device.`
        ) : (
          "Sale saved on this device. Waiting for synchronization."
        )}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setOpen(true)} className={cn(secondarySmall, "h-12 text-base")}>
          <Eye className="size-4" aria-hidden="true" />
          View receipt
        </button>
        <PrintHere rules={rules} shown={{ local: sale }} format={format} language={language} big />
      </div>
      <p className="text-xs text-muted">This receipt is provisional and not a tax invoice. Share the final bill by WhatsApp, email or PDF once it is synchronized.</p>
      <ReceiptDialog db={db} shown={open ? { local: sale } : null} onClose={() => setOpen(false)} />
    </div>
  );
}
