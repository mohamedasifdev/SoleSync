import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { voidPaymentAction } from "@/app/actions/purchasing";
import { PageHeader } from "@/components/inventory/layout";
import { ConfirmAction, PrintButton } from "@/components/purchases/controls";
import { Card, DataTable, DocLink, Facts, Pill, PrintHeader, money } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { PAYMENT_METHODS, formatDate, labelOf } from "@/lib/purchases/constants";
import { getPayment, shopHeader } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Supplier payment", robots: { index: false } };

export default function PaymentPage(props: PageProps<"/w/[slug]/purchases/payments/[paymentId]">) {
  return (
    <Shell>
      <Payment {...props} />
    </Shell>
  );
}

async function Payment({ params }: PageProps<"/w/[slug]/purchases/payments/[paymentId]">) {
  const { slug, paymentId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const found = await getPayment(ctx, paymentId);
  if (!found) notFound();
  const { payment: p, allocations } = found;
  const shop = await shopHeader(ctx);
  const w = `/w/${ctx.shop.slug}`;

  return (
    <>
      <PrintHeader shop={shop} title="Payment voucher" number={p.number} date={p.date} />
      <div className="print:hidden">
        <PageHeader
          title={p.number}
          back={{ href: `${w}/purchases/payments`, label: "Supplier payments" }}
          description={<Pill kind={p.status} />}
          actions={
            <>
              {p.status === "posted" && (
                <ConfirmAction
                  label="Reverse payment"
                  tone="danger"
                  title={`Reverse ${p.number}?`}
                  body="Use this for a payment entered by mistake or a cheque that bounced. A reversing ledger entry is added and the bills become outstanding again."
                  confirmLabel="Reverse payment"
                  reason
                  action={async ({ requestKey, reason }) => {
                    "use server";
                    return voidPaymentAction(ctx.shop.slug, { requestKey, reason, id: p._id });
                  }}
                />
              )}
              <PrintButton />
            </>
          }
        />
      </div>
      <div className="mt-5 grid grid-cols-1 gap-5 print:mt-0">
        <Card>
          <Facts
            columns={4}
            items={[
              ["Paid to", <DocLink key="s" href={`${w}/suppliers/${p.supplierId}`}>{p.supplierName}</DocLink>],
              ["Amount", money(p.amountPaise)],
              ["Date", formatDate(p.date)],
              ["Method", labelOf(PAYMENT_METHODS, p.method)],
              ["Reference", p.reference],
              ["Unused advance", money(p.unallocatedPaise)],
              ["Recorded by", p.createdByName],
              ["Notes", p.notes],
              ...(p.voidReason ? ([["Reversed because", p.voidReason]] as [string, string][]) : []),
            ]}
          />
        </Card>
        <Card title="Bills paid" flush>
          <DataTable
            caption="Allocation of this payment"
            empty={p.status === "void" ? "Reversed: no bill is paid by it." : "Not allocated: held as an advance."}
            rows={allocations}
            rowKey={(a) => a.id}
            columns={[
              { head: "Bill", primary: true, cell: (a) => (a.id === "account" ? a.number : <DocLink href={`${w}/purchases/invoices/${a.id}`}>{a.number}</DocLink>) },
              { head: "Amount", align: "right", cell: (a) => money(a.amount) },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
