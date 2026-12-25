import type { Metadata } from "next";
import { Undo2 } from "lucide-react";
import { Empty, PageHeader, Pagination, SubNav } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Pill, money, purchaseTabs } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { formatDate } from "@/lib/purchases/constants";
import { listReturns, supplierOptions } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Purchase returns", robots: { index: false } };

export default function ReturnsPage(props: PageProps<"/w/[slug]/purchases/returns">) {
  return (
    <Shell>
      <Returns {...props} />
    </Shell>
  );
}

async function Returns({ params, searchParams }: PageProps<"/w/[slug]/purchases/returns">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const sp = await searchParams;
  const query = { q: first(sp.q), status: first(sp.status), supplier: first(sp.supplier) };
  const [list, suppliers] = await Promise.all([listReturns(ctx, { ...query, page: Number(first(sp.page)) }), supplierOptions(ctx, true)]);
  const base = `/w/${ctx.shop.slug}/purchases/returns`;
  const filtered = Object.values(query).some(Boolean);

  return (
    <>
      <PageHeader title="Purchase returns" description="To return goods, open the receipt they arrived on." />
      <SubNav label="Purchase sections" current="returns" items={purchaseTabs(ctx.shop.slug, true)} />
      <Filters
        action={base}
        q={query.q}
        placeholder="Return, receipt or credit note number"
        selects={[
          { name: "status", label: "Status", value: query.status ?? "", options: [{ value: "", label: "All returns" }, { value: "credit", label: "Credit still open" }, { value: "reversed", label: "Reversed" }] },
          { name: "supplier", label: "Supplier", value: query.supplier ?? "", options: [{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))] },
        ]}
      />
      <div className="mt-4 grid gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<Undo2 className="size-5" aria-hidden="true" />} title={filtered ? "No return matches" : "No returns"}>
              {filtered ? "Try different filters." : "Damaged, wrong or extra goods sent back to suppliers are listed here."}
            </Empty>
          ) : (
            <DataTable
              caption="Purchase returns"
              rows={list.rows}
              rowKey={(r) => r._id}
              columns={[
                { head: "Return", primary: true, cell: (r) => <DocLink href={`${base}/${r._id}`} sub={r.supplierName}>{r.number}</DocLink> },
                { head: "Date", cell: (r) => formatDate(r.date) },
                { head: "Receipt", cell: (r) => r.receiptNumber },
                { head: "Pairs", align: "right", cell: (r) => r.lines.reduce((s, l) => s + l.quantity, 0) },
                { head: "Value", align: "right", cell: (r) => money(r.valuePaise) },
                { head: "Open credit", align: "right", cell: (r) => (r.unallocatedPaise ? money(r.unallocatedPaise) : "—") },
                { head: "State", cell: (r) => <Pill kind={r.status} label={r.status === "posted" ? "Returned" : undefined} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["return", "returns"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
