import type { Metadata } from "next";
import { Download, FileText, Plus } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader, Pagination, SubNav } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Pill, invoicePill, money, purchaseTabs } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { shopToday } from "@/lib/purchases/common";
import { formatDate } from "@/lib/purchases/constants";
import { listInvoices, supplierOptions } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Purchase invoices", robots: { index: false } };

export default function InvoicesPage(props: PageProps<"/w/[slug]/purchases/invoices">) {
  return (
    <Shell>
      <Invoices {...props} />
    </Shell>
  );
}

async function Invoices({ params, searchParams }: PageProps<"/w/[slug]/purchases/invoices">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const sp = await searchParams;
  const query = { q: first(sp.q), status: first(sp.status), supplier: first(sp.supplier) };
  const [list, suppliers, today] = await Promise.all([listInvoices(ctx, { ...query, page: Number(first(sp.page)) }), supplierOptions(ctx, true), shopToday(ctx)]);
  const w = `/w/${ctx.shop.slug}`;
  const base = `${w}/purchases/invoices`;
  const filtered = Object.values(query).some(Boolean);

  return (
    <>
      <PageHeader
        title="Purchase invoices"
        actions={
          <>
            <Link href={`${base}/new`} className={primarySmall}>
              <Plus className="size-4" aria-hidden="true" />
              Record invoice
            </Link>
            <a href={`/api/w/${ctx.shop.slug}/purchases/export?type=invoices`} download className={secondarySmall}>
              <Download className="size-4" aria-hidden="true" />
              Export CSV
            </a>
          </>
        }
      />
      <SubNav label="Purchase sections" current="invoices" items={purchaseTabs(ctx.shop.slug, true)} />
      <Filters
        action={base}
        q={query.q}
        placeholder="Purchase or supplier invoice number"
        selects={[
          { name: "status", label: "Status", value: query.status ?? "", options: [{ value: "", label: "All invoices" }, { value: "unpaid", label: "Unpaid" }, { value: "partial", label: "Part paid" }, { value: "paid", label: "Paid" }, { value: "overdue", label: "Overdue" }, { value: "cancelled", label: "Cancelled" }] },
          { name: "supplier", label: "Supplier", value: query.supplier ?? "", options: [{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))] },
        ]}
      />
      <div className="mt-4 grid gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<FileText className="size-5" aria-hidden="true" />} title={filtered ? "No invoice matches" : "No invoices yet"}>
              {filtered ? "Try different filters." : "Record the supplier's bill for goods you received, or use Direct purchase."}
            </Empty>
          ) : (
            <DataTable
              caption="Purchase invoices"
              rows={list.rows}
              rowKey={(i) => i._id}
              columns={[
                { head: "Invoice", primary: true, cell: (i) => <DocLink href={`${base}/${i._id}`} sub={i.supplierName}>{i.number}</DocLink> },
                { head: "Supplier no.", cell: (i) => i.supplierInvoiceNo },
                { head: "Date", cell: (i) => formatDate(i.invoiceDate) },
                { head: "Due", cell: (i) => formatDate(i.dueDate) },
                { head: "Total", align: "right", cell: (i) => money(i.totalPaise) },
                { head: "Outstanding", align: "right", cell: (i) => money(i.outstandingPaise) },
                { head: "State", cell: (i) => <Pill kind={invoicePill(i, today)} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["invoice", "invoices"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
