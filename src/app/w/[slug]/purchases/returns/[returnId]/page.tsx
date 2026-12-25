import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { reverseReturnAction } from "@/app/actions/purchasing";
import { PageHeader } from "@/components/inventory/layout";
import { ConfirmAction, PrintButton } from "@/components/purchases/controls";
import { RecordRefund } from "@/components/purchases/money-forms";
import { Card, DataTable, DocLink, Facts, ItemName, Pill, PrintHeader, money } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { shopToday } from "@/lib/purchases/common";
import { PAYMENT_METHODS, RETURN_CONDITIONS, formatDate, labelOf } from "@/lib/purchases/constants";
import { getReturn, shopHeader } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Purchase return", robots: { index: false } };

export default function ReturnDetailPage(props: PageProps<"/w/[slug]/purchases/returns/[returnId]">) {
  return (
    <Shell>
      <Return {...props} />
    </Shell>
  );
}

async function Return({ params }: PageProps<"/w/[slug]/purchases/returns/[returnId]">) {
  const { slug, returnId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const r = await getReturn(ctx, returnId);
  if (!r) notFound();
  const [shop, today] = await Promise.all([shopHeader(ctx), shopToday(ctx)]);
  const w = `/w/${ctx.shop.slug}`;
  const posted = r.status === "posted";

  return (
    <>
      <PrintHeader shop={shop} title="Return to supplier (debit note)" number={r.number} date={r.date} />
      <div className="print:hidden">
        <PageHeader
          title={r.number}
          back={{ href: `${w}/purchases/returns`, label: "Purchase returns" }}
          description={<Pill kind={r.status} label={posted ? "Returned" : undefined} />}
          actions={
            <>
              {posted && r.unallocatedPaise > 0 && <RecordRefund key={r.unallocatedPaise} slug={ctx.shop.slug} returnId={r._id} waiting={r.unallocatedPaise} today={today} returnDate={r.date} />}
              {posted && r.refunds.length === 0 && (
                <ConfirmAction
                  label="Reverse return"
                  tone="danger"
                  title={`Reverse ${r.number}?`}
                  body="Use this only for a return entered by mistake. The pairs go back into stock and the credit is reversed."
                  confirmLabel="Reverse return"
                  reason
                  action={async ({ requestKey, reason }) => {
                    "use server";
                    return reverseReturnAction(ctx.shop.slug, { requestKey, reason, id: r._id });
                  }}
                />
              )}
              <PrintButton />
            </>
          }
        />
      </div>
      <div className="mt-5 grid grid-cols-1 gap-5 print:mt-0 print:gap-3">
        <Card>
          <Facts
            columns={4}
            items={[
              ["Supplier", <DocLink key="s" href={`${w}/suppliers/${r.supplierId}`}>{r.supplierName}</DocLink>],
              ["Returned from", r.branchName],
              ["Return date", formatDate(r.date)],
              ["Recorded by", r.createdByName],
              ["Goods receipt", <DocLink key="g" href={`${w}/purchases/receipts/${r.receiptId}`}>{r.receiptNumber}</DocLink>],
              ["Invoice", r.invoiceId ? <DocLink key="i" href={`${w}/purchases/invoices/${r.invoiceId}`}>{r.invoiceNumber}</DocLink> : "Not invoiced"],
              ["Supplier credit note", r.creditNoteRef],
              ["Reason", r.reason],
              ["Return value", money(r.valuePaise)],
              ["Refunded", money(r.refundedPaise)],
              ["Credit still open", money(r.unallocatedPaise)],
              ...(r.reverseReason ? ([["Reversed because", r.reverseReason]] as [string, string][]) : []),
            ]}
          />
        </Card>
        <Card title="Items returned" flush>
          <DataTable
            caption="Items returned"
            rows={r.lines}
            rowKey={(l) => l.variantId}
            columns={[
              { head: "Product", primary: true, cell: (l) => <ItemName item={l} /> },
              { head: "Condition", cell: (l) => labelOf(RETURN_CONDITIONS, l.condition) },
              { head: "Pairs", align: "right", cell: (l) => l.quantity },
              { head: "Value", align: "right", cell: (l) => money(l.valuePaise) },
            ]}
          />
        </Card>
        {r.refunds.length > 0 && (
          <Card title="Refunds received" flush>
            <DataTable
              caption="Refunds"
              rows={r.refunds}
              rowKey={(f) => f.id}
              columns={[
                { head: "Date", primary: true, cell: (f) => formatDate(f.date) },
                { head: "Method", cell: (f) => labelOf(PAYMENT_METHODS, f.method) },
                { head: "Reference", cell: (f) => f.reference || "—" },
                { head: "Amount", align: "right", cell: (f) => money(f.amountPaise) },
              ]}
            />
          </Card>
        )}
      </div>
    </>
  );
}
