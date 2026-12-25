import type { Metadata } from "next";
import { UserPlus, UsersRound } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader, Pagination } from "@/components/inventory/layout";
import { Card, DataTable, DocLink } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { formatPaise } from "@/lib/inventory/constants";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { listCustomers } from "@/lib/sales/queries";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Customers", robots: { index: false } };

export default function CustomersPage(props: PageProps<"/w/[slug]/customers">) {
  return (
    <Shell>
      <Customers {...props} />
    </Shell>
  );
}

async function Customers({ params, searchParams }: PageProps<"/w/[slug]/customers">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "customers.manage");
  const sp = await searchParams;
  const q = first(sp.q);
  const list = await listCustomers(ctx, { q, page: Number(first(sp.page)) });
  const base = `/w/${ctx.shop.slug}/customers`;
  type Row = (typeof list.rows)[number];
  return (
    <>
      <PageHeader
        title="Customers"
        description="People who asked to be on their bills. Walk-in customers are not listed."
        actions={
          <Link href={`${base}/new`} className={primarySmall}>
            <UserPlus className="size-4" aria-hidden="true" />
            Add customer
          </Link>
        }
      />
      <Filters action={base} q={q} placeholder="Name or mobile number" />
      <div className="mt-4 grid grid-cols-1 gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<UsersRound className="size-5" aria-hidden="true" />} title={q ? "No customer matches" : "No customers yet"}>
              {q ? "Check the spelling or search by mobile number." : "Add one here, or while billing."}
            </Empty>
          ) : (
            <DataTable<Row>
              caption="Customers"
              rows={list.rows}
              rowKey={(c) => c._id}
              columns={[
                { head: "Customer", primary: true, cell: (c) => <DocLink href={`${base}/${c._id}`}>{c.name}</DocLink> },
                { head: "Mobile", cell: (c) => c.mobile },
                ...(can(ctx, "customers.totals")
                  ? [
                      { head: "Bills", align: "right" as const, cell: (c: Row) => c.bought?.bills ?? 0 },
                      { head: "Bought, less returns", align: "right" as const, cell: (c: Row) => formatPaise(c.bought?.netPaise ?? 0) },
                    ]
                  : []),
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["customer", "customers"]} hrefFor={pageHref(base, { q })} />
      </div>
    </>
  );
}
