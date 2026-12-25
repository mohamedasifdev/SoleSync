import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { Card, DataTable, DocLink, Facts, ItemName } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { DeliveryHistory } from "@/components/receipts/DeliveryHistory";
import { ReceiptDialog } from "@/components/receipts/ReceiptDialog";
import { SalePill, when } from "@/components/sales/shared";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { listDeliveries } from "@/lib/receipts/deliveries";
import { receiptDefaults } from "@/lib/receipts/documents";
import { CANCEL_CONDITIONS, RETURN_REASONS, labelIn, payLabel } from "@/lib/sales/constants";
import { returnDetail } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Return", robots: { index: false } };

export default function ReturnPage(props: PageProps<"/w/[slug]/returns/[returnId]">) {
  return (
    <Shell>
      <Detail {...props} />
    </Shell>
  );
}

async function Detail({ params }: PageProps<"/w/[slug]/returns/[returnId]">) {
  const { slug, returnId } = await params;
  const { ctx } = await requireWorkspace(slug, "returns.operate");
  const [r, timeZone, receipt] = await Promise.all([returnDetail(ctx, returnId), shopTimeZone(ctx), receiptDefaults(ctx)]);
  if (!r) notFound();
  const history = can(ctx, "receipts.history") ? await listDeliveries(ctx.shop.id, r._id) : null;
  const base = `/w/${ctx.shop.slug}`;
  const t = r.totals;
  const x = r.exchange;
  const tax = t.cgstPaise + t.sgstPaise + t.igstPaise;
  return (
    <>
      <PageHeader
        back={{ href: `${base}/returns`, label: "Returns" }}
        title={r.number}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SalePill kind={r.kind} />
            {when(r.createdAt, timeZone)}, {r.branchName}
          </span>
        }
        actions={<ReceiptDialog target={{ slug: ctx.shop.slug, kind: "return", id: r._id }} number={r.number} defaults={receipt} />}
      />
      <div className="mt-6 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card title={r.kind === "cancellation" ? "Goods on the cancelled bill" : "Goods brought back"} flush>
          <DataTable
            caption="Goods"
            rows={r.lines.map((l, i) => ({ ...l, i }))}
            rowKey={(l) => String(l.i)}
            columns={[
              { head: "Item", primary: true, cell: (l) => <ItemName item={l} /> },
              { head: "Pairs", align: "right", cell: (l) => l.quantity },
              ...(r.kind === "cancellation" ? [] : [{ head: "Reason", cell: (l: (typeof r.lines)[number]) => labelIn(RETURN_REASONS, l.reason) }]),
              { head: "Condition", cell: (l) => labelIn(CANCEL_CONDITIONS, l.condition) },
              { head: "Stock", cell: (l) => (l.restocked ? "Back in stock" : "Not restocked") },
              { head: "Value", align: "right", cell: (l) => formatPaise(l.refundPaise) },
            ]}
          />
        </Card>
        <div className="grid min-w-0 grid-cols-1 gap-5">
          <Card title="Money">
            <dl className="space-y-1.5 text-sm">
              <Row label="Value of the goods" value={formatPaise(t.refundPaise)} strong />
              {tax > 0 && <Row label={`${t.igstPaise ? "IGST" : "CGST + SGST"} reversed`} value={formatPaise(tax)} />}
              {x && <Row label="New bill" value={formatPaise(x.totalPaise)} />}
              {x && x.differencePaise > 0 && <Row label="Customer paid" value={formatPaise(x.differencePaise)} strong />}
              {r.refunds.map((f, i) => (
                <Row key={i} label={`Refunded by ${payLabel(f.method)}${f.reference ? ` (${f.reference})` : ""}`} value={formatPaise(f.amountPaise)} strong />
              ))}
              {!r.refunds.length && !(x && x.differencePaise > 0) && <p className="text-muted">No money changed hands.</p>}
            </dl>
          </Card>
          <Card title="Details">
            <Facts
              columns={2}
              items={[
                ["Original bill", <DocLink key="b" href={`${base}/sales/${r.saleId}`}>{r.saleNumber}</DocLink>],
                ...(x ? ([["New bill", <DocLink key="n" href={`${base}/sales/${x.saleId}`}>{x.saleNumber}</DocLink>]] as [string, React.ReactNode][]) : []),
                ["Customer", r.customerName || "Walk-in"],
                ["Recorded by", r.createdByName],
                ...(r.notes ? ([[r.kind === "cancellation" ? "Reason" : "Note", r.notes]] as [string, string][]) : []),
              ]}
            />
          </Card>
          {history && <DeliveryHistory rows={history} timeZone={timeZone} />}
        </div>
      </div>
    </>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className={strong ? "font-semibold text-ink" : "text-muted"}>{label}</dt>
      <dd className={strong ? "font-bold text-ink tabular-nums" : "text-ink-soft tabular-nums"}>{value}</dd>
    </div>
  );
}
