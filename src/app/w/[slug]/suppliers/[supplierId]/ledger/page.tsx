import type { Metadata } from "next";
import { Download } from "lucide-react";
import { notFound } from "next/navigation";
import { FilterForm } from "@/components/inventory/FilterForm";
import { PageHeader } from "@/components/inventory/layout";
import { PrintButton } from "@/components/purchases/controls";
import { Card, DataTable, DocLink, Figures, PrintHeader, money } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { inputClass, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/purchases/constants";
import { getSupplier, shopHeader, statement } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Supplier ledger", robots: { index: false } };

export default function LedgerPage(props: PageProps<"/w/[slug]/suppliers/[supplierId]/ledger">) {
  return (
    <Shell>
      <Ledger {...props} />
    </Shell>
  );
}

const PATHS: Record<string, string> = { invoice: "invoices", invoice_cancel: "invoices", payment: "payments", payment_void: "payments", return: "returns", refund: "returns", return_reversal: "returns" };

async function Ledger({ params, searchParams }: PageProps<"/w/[slug]/suppliers/[supplierId]/ledger">) {
  const { slug, supplierId } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const supplier = await getSupplier(ctx, supplierId);
  if (!supplier) notFound();
  const sp = await searchParams;
  const from = first(sp.from) ?? "";
  const to = first(sp.to) ?? "";
  const [data, shop] = await Promise.all([statement(ctx, supplier.id, from, to), shopHeader(ctx)]);
  if (!data) notFound();
  const w = `/w/${ctx.shop.slug}`;
  const base = `${w}/suppliers/${supplier.id}`;
  const query = new URLSearchParams({ type: "ledger", supplier: supplier.id, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const balance = (n: number) => (n < 0 ? `${money(-n)} advance` : money(n));
  const period = from || to ? `${from ? formatDate(from) : "Start"} to ${to ? formatDate(to) : "today"}` : "All transactions";

  return (
    <>
      <PrintHeader shop={shop} title="Supplier statement" number={supplier.name} />
      <div className="print:hidden">
        <PageHeader
          title={`Ledger: ${supplier.name}`}
          back={{ href: base, label: supplier.name }}
          actions={
            <>
              <PrintButton label="Print statement" />
              <a href={`/api/w/${ctx.shop.slug}/purchases/export?${query}`} download className={secondarySmall}>
                <Download className="size-4" aria-hidden="true" />
                Export CSV
              </a>
            </>
          }
        />
        <FilterForm action={`${base}/ledger`} className="mt-5 flex flex-wrap items-end gap-3">
          {(["from", "to"] as const).map((k) => (
            <label key={k} className="text-sm font-semibold text-ink">
              {k === "from" ? "From" : "To"}
              <input type="date" name={k} defaultValue={k === "from" ? from : to} className={cn(inputClass, "mt-1.5 h-10 w-44")} />
            </label>
          ))}
          <noscript>
            <button type="submit" className={secondarySmall}>
              Apply
            </button>
          </noscript>
        </FilterForm>
      </div>
      <p className="mt-3 text-sm text-muted print:mt-0 print:text-ink">{period}</p>
      <div className="mt-3 grid gap-5">
        <Figures
          items={[
            { label: "Brought forward", value: balance(data.opening) },
            { label: "Billed", value: money(data.credit) },
            { label: "Paid or returned", value: money(data.debit) },
            { label: "Closing balance", value: balance(data.closing) },
          ]}
        />
        <Card flush>
          <DataTable
            caption="Ledger entries, oldest first"
            empty="No entries in this period."
            rows={data.rows}
            rowKey={(r) => r.id}
            columns={[
              { head: "Date", cell: (r) => <span className="whitespace-nowrap">{formatDate(r.date)}</span> },
              {
                head: "Transaction",
                primary: true,
                cell: (r) => (
                  <>
                    {r.label}{" "}
                    {r.refId && PATHS[r.type] ? <DocLink href={`${w}/purchases/${PATHS[r.type]}/${r.refId}`}>{r.refNumber}</DocLink> : r.refNumber}
                    {r.note && <span className="block text-xs font-normal text-muted">{r.note}</span>}
                  </>
                ),
              },
              { head: "Paid or returned", align: "right", cell: (r) => (r.debit ? money(r.debit) : "—") },
              { head: "Billed", align: "right", cell: (r) => (r.credit ? money(r.credit) : "—") },
              { head: "Balance", align: "right", cell: (r) => <span className="font-semibold text-ink">{balance(r.balance)}</span> },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
