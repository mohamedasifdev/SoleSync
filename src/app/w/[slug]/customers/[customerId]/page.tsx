import type { Metadata } from "next";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Facts, Figures } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { SalePill, methodsText, when } from "@/components/sales/shared";
import { secondarySmall } from "@/components/workspace/styles";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { customerDetail } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Customer", robots: { index: false } };

export default function CustomerPage(props: PageProps<"/w/[slug]/customers/[customerId]">) {
  return (
    <Shell>
      <Detail {...props} />
    </Shell>
  );
}

async function Detail({ params }: PageProps<"/w/[slug]/customers/[customerId]">) {
  const { slug, customerId } = await params;
  const { ctx } = await requireWorkspace(slug, "customers.manage");
  const [data, timeZone] = await Promise.all([customerDetail(ctx, customerId), shopTimeZone(ctx)]);
  if (!data) notFound();
  const { customer: c, sales, returns, totals } = data;
  const base = `/w/${ctx.shop.slug}`;
  const all = can(ctx, "sales.all");
  return (
    <>
      <PageHeader
        back={{ href: `${base}/customers`, label: "Customers" }}
        title={c.name}
        description={c.mobile}
        actions={
          <Link href={`${base}/customers/${c._id}/edit`} className={secondarySmall}>
            <Pencil className="size-4" aria-hidden="true" />
            Edit
          </Link>
        }
      />
      <div className="mt-6 grid grid-cols-1 gap-5">
        {totals && (
          <Figures
            items={[
              { label: "Bought, less returns", value: formatPaise(totals.netPaise), note: ctx.role === "owner" ? "All branches" : "At your branches" },
              { label: "Bills", value: String(totals.bills) },
              { label: "Returns and exchanges", value: String(returns.length) },
            ]}
          />
        )}
        <Card title="Bills" flush>
          <DataTable
            caption="Bills of this customer"
            rows={sales}
            rowKey={(s) => s._id}
            empty={all ? "No bills yet." : "You have not billed this customer."}
            columns={[
              { head: "Bill", primary: true, cell: (s) => <DocLink href={`${base}/sales/${s._id}`}>{s.number}</DocLink> },
              { head: "Date", cell: (s) => when(s.createdAt, timeZone) },
              { head: "Items", cell: (s) => s.lines.map((l) => `${l.quantity} × ${l.productName} ${l.colour} ${l.size}`).join(", ") },
              { head: "Paid by", cell: (s) => methodsText(s.payments) },
              { head: "Total", align: "right", cell: (s) => formatPaise(s.totals.totalPaise) },
              { head: "Status", cell: (s) => <SalePill kind={s.status} /> },
            ]}
          />
        </Card>
        <Card title="Returns and exchanges" flush>
          <DataTable
            caption="Returns and exchanges of this customer"
            rows={returns}
            rowKey={(r) => r._id}
            empty="Nothing returned."
            columns={[
              { head: "Number", primary: true, cell: (r) => <DocLink href={`${base}/returns/${r._id}`}>{r.number}</DocLink> },
              { head: "Type", cell: (r) => <SalePill kind={r.kind} /> },
              { head: "Bill", cell: (r) => r.saleNumber },
              { head: "Date", cell: (r) => when(r.createdAt, timeZone) },
              { head: "Value", align: "right", cell: (r) => formatPaise(r.totals.refundPaise) },
            ]}
          />
        </Card>
        <Card title="Details">
          <Facts items={[["Email", c.email], ["GSTIN", c.gstin], ["Address", c.address], ["Notes", c.notes]]} columns={2} />
        </Card>
      </div>
    </>
  );
}
