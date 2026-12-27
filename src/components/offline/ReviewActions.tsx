"use client";

import { decideBillAction } from "@/app/actions/offline";
import { ConfirmAction } from "@/components/purchases/controls";
import { formatPaise } from "@/lib/inventory/constants";

/** What a person may do with a bill that could not be recorded. The server decides again whether they may. */
export function ReviewActions({ slug, id, reference, totalPaise, mayAccept, owner }: { slug: string; id: string; reference: string; totalPaise: number; mayAccept: boolean; owner: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {mayAccept && (
        <ConfirmAction
          label="Accept and record"
          tone="primary"
          title={`Record ${reference}?`}
          confirmLabel="Record the sale"
          reason
          body={`The sale is recorded exactly as the customer paid it, ${formatPaise(totalPaise)}, with the next bill number, and its pairs leave the stock.`}
          action={({ reason }) => decideBillAction(slug, id, "accept", reason)}
        />
      )}
      <ConfirmAction label="Try again" title={`Try ${reference} again?`} confirmLabel="Try again" body="Use this after correcting what stopped it, such as the stock of a size." action={() => decideBillAction(slug, id, "retry", "")} />
      {owner && (
        <ConfirmAction
          label="Close without recording"
          tone="danger"
          title={`Close ${reference} without a sale?`}
          confirmLabel="Close the bill"
          reason
          body={`No sale, payment or stock change is made. If ${formatPaise(totalPaise)} was really taken, record it another way. The bill and your reason are kept.`}
          action={({ reason }) => decideBillAction(slug, id, "close", reason)}
        />
      )}
    </div>
  );
}
