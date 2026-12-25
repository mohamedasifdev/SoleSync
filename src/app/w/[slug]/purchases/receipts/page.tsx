import type { Metadata } from "next";
import { PackageCheck } from "lucide-react";
import { Empty, PageHeader, Pagination, SubNav } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Pill, purchaseTabs } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { formatDate } from "@/lib/purchases/constants";
import { listReceipts, supplierOptions } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Goods received", robots: { index: false } };

export default function ReceiptsPage(props: PageProps<"/w/[slug]/purchases/receipts">) {
  return (
    <Shell>
      <Receipts {...props} />
    </Shell>
  );
}

async function Receipts({ params, searchParams }: PageProps<"/w/[slug]/purchases/receipts">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.view");
  const sp = await searchParams;
  const query = { q: first(sp.q), status: first(sp.status), supplier: first(sp.supplier), branch: first(sp.branch) };
  const [list, suppliers] = await Promise.all([listReceipts(ctx, { ...query, page: Number(first(sp.page)) }), supplierOptions(ctx, true)]);
  const base = `/w/${ctx.shop.slug}/purchases/receipts`;
  const finance = can(ctx, "purchases.finance");
  const filtered = Object.values(query).some(Boolean);

  return (
    <>
      <PageHeader title="Goods received" description="Every delivery, with who counted it." />
      <SubNav label="Purchase sections" current="receipts" items={purchaseTabs(ctx.shop.slug, finance)} />
      <Filters
        action={base}
        q={query.q}
        placeholder="Receipt, order, challan or article"
        selects={[
          { name: "status", label: "Status", value: query.status ?? "", options: [{ value: "", label: "All receipts" }, ...(finance ? [{ value: "unbilled", label: "Not yet invoiced" }] : []), { value: "reversed", label: "Reversed" }] },
          { name: "supplier", label: "Supplier", value: query.supplier ?? "", options: [{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))] },
          ...(ctx.branches.length > 1 ? [{ name: "branch", label: "Branch", value: query.branch ?? "", options: [{ value: "", label: "All branches" }, ...ctx.branches.map((b) => ({ value: b.id, label: b.name }))] }] : []),
        ]}
      />
      <div className="mt-4 grid gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<PackageCheck className="size-5" aria-hidden="true" />} title={filtered ? "No receipt matches" : "Nothing received yet"}>
              {filtered ? "Try different filters." : "Open a confirmed purchase order and choose Receive goods."}
            </Empty>
          ) : (
            <DataTable
              caption="Goods receipts"
              rows={list.rows}
              rowKey={(r) => r._id}
              columns={[
                { head: "Receipt", primary: true, cell: (r) => <DocLink href={`${base}/${r._id}`} sub={r.supplierName}>{r.number}</DocLink> },
                { head: "Date", cell: (r) => formatDate(r.receivedDate) },
                { head: "Order", cell: (r) => r.orderNumber || "Direct" },
                { head: "Branch", cell: (r) => r.branchName },
                { head: "Accepted", align: "right", cell: (r) => r.accepted },
                { head: "Rejected", align: "right", cell: (r) => r.rejected },
                ...(finance ? [{ head: "Invoice", cell: (r: (typeof list.rows)[number]) => (r.invoiceId ? r.invoiceNumber : r.status === "posted" ? "Not invoiced" : "—") }] : []),
                { head: "State", cell: (r) => <Pill kind={r.status} label={r.status === "posted" ? "Received" : undefined} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["receipt", "receipts"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
