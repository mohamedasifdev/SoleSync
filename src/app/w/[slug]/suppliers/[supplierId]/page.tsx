import type { Metadata } from "next";
import { Archive, ArchiveRestore, IndianRupee, Pencil, ShoppingBag, Trash2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { archiveSupplierAction, deleteSupplierAction } from "@/app/actions/purchasing";
import { PageHeader, SubNav } from "@/components/inventory/layout";
import { ConfirmAction } from "@/components/purchases/controls";
import { AdjustBalance, ApplyCredit } from "@/components/purchases/money-forms";
import { Card, DataTable, DocLink, Facts, Figures, Pill, invoicePill, money } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { PAYMENT_METHODS, PAYMENT_TERMS, formatDate, labelOf, todayIn } from "@/lib/purchases/constants";
import { getSupplier, listInvoices, listOrders, listPayments, listReceipts, supplierMoney } from "@/lib/purchases/queries";
import { shopTimeZone } from "@/lib/dashboard/data";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Supplier", robots: { index: false } };

export default function SupplierPage(props: PageProps<"/w/[slug]/suppliers/[supplierId]">) {
  return (
    <Shell>
      <Supplier {...props} />
    </Shell>
  );
}

async function Supplier({ params, searchParams }: PageProps<"/w/[slug]/suppliers/[supplierId]">) {
  const { slug, supplierId } = await params;
  const { ctx } = await requireWorkspace(slug, "suppliers.view");
  const supplier = await getSupplier(ctx, supplierId);
  if (!supplier) notFound();
  const finance = can(ctx, "purchases.finance");
  const manage = can(ctx, "suppliers.manage");
  const requested = first((await searchParams).tab);
  const tab = requested === "purchases" || (requested === "payments" && finance) ? requested : "overview";
  const w = `/w/${ctx.shop.slug}`;
  const base = `${w}/suppliers/${supplier.id}`;
  const [summary, today] = await Promise.all([supplierMoney(ctx, supplier.id), shopTimeZone(ctx).then(todayIn)]);
  const open = supplier.status === "active" && !supplier.archived;

  const contact: [string, React.ReactNode][] = [
    ["Contact person", supplier.contactPerson],
    ["Mobile", supplier.mobile],
    ["Alternate number", supplier.altMobile],
    ["Email", supplier.email],
    ["GSTIN", supplier.gstin],
    ["Billing address", supplier.billingAddress],
    ["Shipping address", supplier.shippingAddress],
  ];
  if (finance) {
    contact.push(
      ["PAN", supplier.pan],
      ["Payment terms", labelOf(PAYMENT_TERMS, supplier.paymentTermDays ?? 0)],
      ["Credit limit", supplier.creditLimit ? money(supplier.creditLimit) : "Not set"],
      ["Opening balance", money(supplier.openingBalance)],
      ["Notes", supplier.notes],
    );
  }

  return (
    <>
      <PageHeader
        title={supplier.name}
        back={{ href: `${w}/suppliers`, label: "Suppliers" }}
        description={<Pill kind={supplier.archived ? "archived" : supplier.status} />}
        actions={
          <>
            {finance && (
              <Link href={`${w}/purchases/payments/new?supplier=${supplier.id}`} className={primarySmall}>
                <IndianRupee className="size-4" aria-hidden="true" />
                Record payment
              </Link>
            )}
            {finance && open && (
              <Link href={`${w}/purchases/direct?supplier=${supplier.id}`} className={secondarySmall}>
                <ShoppingBag className="size-4" aria-hidden="true" />
                New purchase
              </Link>
            )}
            {manage && (
              <>
                <Link href={`${base}/edit`} className={secondarySmall}>
                  <Pencil className="size-4" aria-hidden="true" />
                  Edit
                </Link>
                <ConfirmAction
                  label={supplier.archived ? "Restore" : "Archive"}
                  icon={supplier.archived ? <ArchiveRestore className="size-4" aria-hidden="true" /> : <Archive className="size-4" aria-hidden="true" />}
                  title={supplier.archived ? `Restore ${supplier.name}?` : `Archive ${supplier.name}?`}
                  body={supplier.archived ? "You can buy from this supplier again." : "The supplier is hidden from new purchases. All records and balances are kept, and you can still record payments."}
                  confirmLabel={supplier.archived ? "Restore supplier" : "Archive supplier"}
                  action={archiveSupplierAction.bind(null, ctx.shop.slug, supplier.id, !supplier.archived)}
                />
                {!supplier.hasHistory && (
                  <ConfirmAction
                    label="Delete"
                    tone="danger"
                    icon={<Trash2 className="size-4" aria-hidden="true" />}
                    title={`Delete ${supplier.name}?`}
                    body="This supplier has no purchases, payments or balance. Deleting cannot be undone."
                    confirmLabel="Delete supplier"
                    goTo={`${w}/suppliers`}
                    action={deleteSupplierAction.bind(null, ctx.shop.slug, supplier.id)}
                  />
                )}
              </>
            )}
          </>
        }
      />
      <SubNav
        label="Supplier sections"
        current={tab}
        items={[
          { key: "overview", label: "Overview", href: base },
          { key: "purchases", label: "Purchases", href: `${base}?tab=purchases` },
          ...(finance
            ? [
                { key: "payments", label: "Payments", href: `${base}?tab=payments` },
                { key: "ledger", label: "Ledger", href: `${base}/ledger` },
              ]
            : []),
        ]}
      />

      <div className="mt-5 grid grid-cols-1 gap-5">
        {tab === "overview" && (
          <>
            {summary && (
              <Figures
                items={[
                  { label: summary.balance < 0 ? "Advance with supplier" : "You owe", value: money(Math.abs(summary.balance)), note: supplier.creditLimit && summary.balance > supplier.creditLimit ? "Over the credit limit" : "Ledger balance", tone: supplier.creditLimit && summary.balance > supplier.creditLimit ? "bad" : undefined },
                  { label: "Overdue", value: money(summary.overdue), tone: summary.overdue ? "bad" : undefined },
                  { label: "Unused credit", value: money(summary.unusedCredit), note: "Advances and returns" },
                  { label: "Total purchases", value: money(summary.purchased), note: `${summary.invoices} ${summary.invoices === 1 ? "invoice" : "invoices"}` },
                ]}
              />
            )}
            {summary && (
              <Card
                title="Outstanding bills"
                flush
                action={
                  <div className="flex flex-wrap gap-2">
                    <ApplyCredit slug={ctx.shop.slug} supplierId={supplier.id} credits={summary.credits} bills={summary.bills} />
                    <AdjustBalance slug={ctx.shop.slug} supplierId={supplier.id} today={today} />
                  </div>
                }
              >
                <DataTable
                  caption="Outstanding bills"
                  empty="Nothing is outstanding."
                  rows={summary.bills}
                  rowKey={(b) => b.id}
                  columns={[
                    { head: "Bill", primary: true, cell: (b) => (b.id === "account" ? b.number : <DocLink href={`${w}/purchases/invoices/${b.id}`}>{b.number}</DocLink>) },
                    { head: "Due", cell: (b) => (b.dueDate ? <span className={b.overdue ? "font-semibold text-critical" : undefined}>{formatDate(b.dueDate)}{b.overdue ? ", overdue" : ""}</span> : "—") },
                    { head: "Outstanding", align: "right", cell: (b) => money(b.outstanding) },
                  ]}
                />
              </Card>
            )}
            <Card title="Details">
              <Facts items={contact} />
            </Card>
          </>
        )}
        {tab === "purchases" && <Purchases />}
        {tab === "payments" && <Payments />}
      </div>
    </>
  );

  async function Purchases() {
    const [orders, receipts, invoices] = await Promise.all([listOrders(ctx, { supplier: supplier!.id }), listReceipts(ctx, { supplier: supplier!.id }), finance ? listInvoices(ctx, { supplier: supplier!.id }) : null]);
    return (
      <>
        {invoices && (
          <Card title="Invoices" flush action={<DocLink href={`${w}/purchases/invoices?supplier=${supplier!.id}`}>{`All ${invoices.total}`}</DocLink>}>
            <DataTable
              caption="Invoices"
              empty="No invoices yet."
              rows={invoices.rows.slice(0, 10)}
              rowKey={(i) => i._id}
              columns={[
                { head: "Invoice", primary: true, cell: (i) => <DocLink href={`${w}/purchases/invoices/${i._id}`} sub={i.supplierInvoiceNo}>{i.number}</DocLink> },
                { head: "Date", cell: (i) => formatDate(i.invoiceDate) },
                { head: "Total", align: "right", cell: (i) => money(i.totalPaise) },
                { head: "State", cell: (i) => <Pill kind={invoicePill(i, today)} /> },
              ]}
            />
          </Card>
        )}
        <Card title="Purchase orders" flush action={<DocLink href={`${w}/purchases/orders?supplier=${supplier!.id}`}>{`All ${orders.total}`}</DocLink>}>
          <DataTable
            caption="Purchase orders"
            empty="No purchase orders yet."
            rows={orders.rows.slice(0, 10)}
            rowKey={(o) => o._id}
            columns={[
              { head: "Order", primary: true, cell: (o) => <DocLink href={`${w}/purchases/orders/${o._id}`} sub={o.branchName}>{o.number}</DocLink> },
              { head: "Date", cell: (o) => formatDate(o.orderDate) },
              { head: "Received", align: "right", cell: (o) => `${o.received} of ${o.quantity}` },
              { head: "State", cell: (o) => <Pill kind={o.status} /> },
            ]}
          />
        </Card>
        <Card title="Goods received" flush action={<DocLink href={`${w}/purchases/receipts?supplier=${supplier!.id}`}>{`All ${receipts.total}`}</DocLink>}>
          <DataTable
            caption="Goods receipts"
            empty="Nothing received yet."
            rows={receipts.rows.slice(0, 10)}
            rowKey={(r) => r._id}
            columns={[
              { head: "Receipt", primary: true, cell: (r) => <DocLink href={`${w}/purchases/receipts/${r._id}`} sub={r.orderNumber || "Direct"}>{r.number}</DocLink> },
              { head: "Date", cell: (r) => formatDate(r.receivedDate) },
              { head: "Branch", cell: (r) => r.branchName },
              { head: "Pairs", align: "right", cell: (r) => r.accepted },
              { head: "State", cell: (r) => <Pill kind={r.status} label={r.status === "posted" ? "Received" : undefined} /> },
            ]}
          />
        </Card>
      </>
    );
  }

  async function Payments() {
    const payments = await listPayments(ctx, { supplier: supplier!.id });
    return (
      <Card title="Payment history" flush action={<DocLink href={`${w}/purchases/payments?supplier=${supplier!.id}`}>{`All ${payments.total}`}</DocLink>}>
        <DataTable
          caption="Payments"
          empty="No payments recorded."
          rows={payments.rows}
          rowKey={(p) => p._id}
          columns={[
            { head: "Payment", primary: true, cell: (p) => <DocLink href={`${w}/purchases/payments/${p._id}`} sub={p.reference}>{p.number}</DocLink> },
            { head: "Date", cell: (p) => formatDate(p.date) },
            { head: "Method", cell: (p) => labelOf(PAYMENT_METHODS, p.method) },
            { head: "Amount", align: "right", cell: (p) => money(p.amountPaise) },
            { head: "State", cell: (p) => <Pill kind={p.status} /> },
          ]}
        />
      </Card>
    );
  }
}
