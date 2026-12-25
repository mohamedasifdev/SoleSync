import type { Metadata } from "next";
import { ClipboardList, Plus } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader, Pagination, SubNav } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Pill, money, purchaseTabs } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { ORDER_STATUSES, formatDate } from "@/lib/purchases/constants";
import { listOrders, supplierOptions } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Purchase orders", robots: { index: false } };

export default function OrdersPage(props: PageProps<"/w/[slug]/purchases/orders">) {
  return (
    <Shell>
      <Orders {...props} />
    </Shell>
  );
}

async function Orders({ params, searchParams }: PageProps<"/w/[slug]/purchases/orders">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.view");
  const sp = await searchParams;
  const query = { q: first(sp.q), status: first(sp.status), supplier: first(sp.supplier), branch: first(sp.branch) };
  const [list, suppliers] = await Promise.all([listOrders(ctx, { ...query, page: Number(first(sp.page)) }), supplierOptions(ctx, true)]);
  const base = `/w/${ctx.shop.slug}/purchases/orders`;
  const costs = can(ctx, "purchases.costs");
  const add = (
    <Link href={`${base}/new`} className={primarySmall}>
      <Plus className="size-4" aria-hidden="true" />
      New purchase order
    </Link>
  );
  const filtered = Object.values(query).some(Boolean);

  return (
    <>
      <PageHeader title="Purchase orders" actions={add} />
      <SubNav label="Purchase sections" current="orders" items={purchaseTabs(ctx.shop.slug, can(ctx, "purchases.finance"))} />
      <Filters
        action={base}
        q={query.q}
        placeholder="Order number, supplier or article"
        selects={[
          { name: "status", label: "Status", value: query.status ?? "", options: [{ value: "", label: "Any status" }, { value: "open", label: "Awaiting delivery" }, ...ORDER_STATUSES] },
          { name: "supplier", label: "Supplier", value: query.supplier ?? "", options: [{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))] },
          ...(ctx.branches.length > 1 ? [{ name: "branch", label: "Branch", value: query.branch ?? "", options: [{ value: "", label: "All branches" }, ...ctx.branches.map((b) => ({ value: b.id, label: b.name }))] }] : []),
        ]}
      />
      <div className="mt-4 grid gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<ClipboardList className="size-5" aria-hidden="true" />} title={filtered ? "No order matches" : "No purchase orders yet"} action={!filtered && add}>
              {filtered ? "Try different filters." : "Order stock from a supplier size by size, then receive it when it arrives."}
            </Empty>
          ) : (
            <DataTable
              caption="Purchase orders"
              rows={list.rows}
              rowKey={(o) => o._id}
              columns={[
                { head: "Order", primary: true, cell: (o) => <DocLink href={`${base}/${o._id}`} sub={o.supplierName}>{o.number}</DocLink> },
                { head: "Date", cell: (o) => formatDate(o.orderDate) },
                { head: "Branch", cell: (o) => o.branchName },
                { head: "Received", align: "right", cell: (o) => `${o.received} of ${o.quantity}` },
                ...(costs ? [{ head: "Total", align: "right" as const, cell: (o: (typeof list.rows)[number]) => money(o.totals?.totalPaise) }] : []),
                { head: "Status", cell: (o) => <Pill kind={o.status} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["order", "orders"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
