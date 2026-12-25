import type { Metadata } from "next";
import { Plus, Truck } from "lucide-react";
import Link from "next/link";
import { Empty, PageHeader, Pagination } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Pill, money } from "@/components/purchases/shared";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { primarySmall } from "@/components/workspace/styles";
import { listSuppliers } from "@/lib/purchases/queries";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Suppliers", robots: { index: false } };

export default function SuppliersPage(props: PageProps<"/w/[slug]/suppliers">) {
  return (
    <Shell>
      <Suppliers {...props} />
    </Shell>
  );
}

async function Suppliers({ params, searchParams }: PageProps<"/w/[slug]/suppliers">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "suppliers.view");
  const sp = await searchParams;
  const query = { q: first(sp.q), status: first(sp.status), sort: first(sp.sort) };
  const list = await listSuppliers(ctx, { ...query, page: Number(first(sp.page)) });
  const base = `/w/${ctx.shop.slug}/suppliers`;
  const finance = can(ctx, "purchases.finance");
  const manage = can(ctx, "suppliers.manage");
  const add = manage && (
    <Link href={`${base}/new`} className={primarySmall}>
      <Plus className="size-4" aria-hidden="true" />
      Add supplier
    </Link>
  );
  const filtered = Boolean(query.q || query.status);

  return (
    <>
      <PageHeader title="Suppliers" description={finance ? "Who you buy from, and what you owe each of them." : "Contact details of your shop's suppliers."} actions={add} />
      <Filters
        action={base}
        q={query.q}
        placeholder="Name, contact, mobile or GSTIN"
        selects={[
          { name: "status", label: "Status", value: query.status ?? "", options: [{ value: "", label: "All current" }, { value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }, { value: "archived", label: "Archived" }] },
          {
            name: "sort",
            label: "Sort by",
            value: query.sort ?? "",
            options: [{ value: "", label: "Name A to Z" }, { value: "name-desc", label: "Name Z to A" }, { value: "newest", label: "Newest first" }, ...(finance ? [{ value: "balance", label: "Highest balance" }] : [])],
          },
        ]}
      />
      <div className="mt-4 grid gap-4">
        <Card flush>
          {list.total === 0 ? (
            <Empty icon={<Truck className="size-5" aria-hidden="true" />} title={filtered ? "No supplier matches" : "No suppliers yet"} action={!filtered && add}>
              {filtered ? "Try another search or status." : manage ? "Add the companies and wholesalers you buy footwear from." : "The shop owner adds suppliers."}
            </Empty>
          ) : (
            <DataTable
              caption="Suppliers"
              rows={list.rows}
              rowKey={(s) => s.id}
              columns={[
                { head: "Supplier", primary: true, cell: (s) => <DocLink href={`${base}/${s.id}`} sub={s.contactPerson}>{s.name}</DocLink> },
                { head: "Mobile", cell: (s) => <a href={`tel:${s.mobile.replace(/\s/g, "")}`} className="hover:underline">{s.mobile}</a> },
                { head: "GSTIN", cell: (s) => s.gstin || "—" },
                ...(finance ? [{ head: "Balance", align: "right" as const, cell: (s: (typeof list.rows)[number]) => (s.balance! < 0 ? `${money(-s.balance!)} advance` : money(s.balance)) }] : []),
                { head: "Status", cell: (s) => <Pill kind={s.archived ? "archived" : s.status} /> },
              ]}
            />
          )}
        </Card>
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["supplier", "suppliers"]} hrefFor={pageHref(base, query)} />
      </div>
    </>
  );
}
