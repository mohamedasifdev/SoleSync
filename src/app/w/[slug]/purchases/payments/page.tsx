import type { Metadata } from "next";
import { Download, IndianRupee, Plus } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader, Pagination, SubNav } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Pill, money, purchaseTabs } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { PAYMENT_METHODS, formatDate, labelOf } from "@/lib/purchases/constants";
import { listPayments, supplierOptions } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Supplier payments", robots: { index: false } };

export default function PaymentsPage(props: PageProps<"/w/[slug]/purchases/payments">) {
  return (
    <Shell>
      <Payments {...props} />
    </Shell>
  );
}

async function Payments({ params, searchParams }: PageProps<"/w/[slug]/purchases/payments">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const sp = await searchParams;
  const query = { q: first(sp.q), status: first(sp.status), supplier: first(sp.supplier) };
  const [list, suppliers] = await Promise.all([listPayments(ctx, { ...query, page: Number(first(sp.page)) }), supplierOptions(ctx, true)]);
  const base = `/w/${ctx.shop.slug}/purchases/payments`;
  const filtered = Object.values(query).some(Boolean);

  return (
    <>
      <PageHeader
        title="Supplier payments"
        actions={
          <>
            <Link href={`${base}/new`} className={primarySmall}>
              <Plus className="size-4" aria-hidden="true" />
              Record payment
            </Link>
            <a href={`/api/w/${ctx.shop.slug}/purchases/export?type=payments`} download className={secondarySmall}>
              <Download className="size-4" aria-hidden="true" />
              Export CSV
            </a>
          </>
        }
      />
      <SubNav label="Purchase sections" current="payments" items={purchaseTabs(ctx.shop.slug, true)} />
      <Filters
        action={base}
        q={query.q}
        placeholder="Payment number, supplier or reference"
        selects={[
          { name: "status", label: "Status", value: query.status ?? "", options: [{ value: "", label: "All payments" }, { value: "advance", label: "With unused advance" }, { value: "void", label: "Reversed" }] },
          { name: "supplier", label: "Supplier", value: query.supplier ?? "", options: [{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))] },
        ]}
      />
      <div className="mt-4 grid gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<IndianRupee className="size-5" aria-hidden="true" />} title={filtered ? "No payment matches" : "No payments yet"}>
              {filtered ? "Try different filters." : "Record money paid to a supplier against their bills, or as an advance."}
            </Empty>
          ) : (
            <DataTable
              caption="Supplier payments"
              rows={list.rows}
              rowKey={(p) => p._id}
              columns={[
                { head: "Payment", primary: true, cell: (p) => <DocLink href={`${base}/${p._id}`} sub={p.supplierName}>{p.number}</DocLink> },
                { head: "Date", cell: (p) => formatDate(p.date) },
                { head: "Method", cell: (p) => labelOf(PAYMENT_METHODS, p.method) },
                { head: "Reference", cell: (p) => p.reference || "—" },
                { head: "Amount", align: "right", cell: (p) => money(p.amountPaise) },
                { head: "Unused advance", align: "right", cell: (p) => (p.unallocatedPaise ? money(p.unallocatedPaise) : "—") },
                { head: "State", cell: (p) => <Pill kind={p.status} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["payment", "payments"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
