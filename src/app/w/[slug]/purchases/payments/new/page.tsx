import type { Metadata } from "next";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { PaymentForm } from "@/components/purchases/money-forms";
import { Card, DocLink } from "@/components/purchases/shared";
import { Shell } from "@/components/purchases/Shell";
import { shopToday } from "@/lib/purchases/common";
import { getSupplier, supplierMoney, supplierOptions } from "@/lib/purchases/queries";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Record payment", robots: { index: false } };

export default function NewPaymentPage(props: PageProps<"/w/[slug]/purchases/payments/new">) {
  return (
    <Shell>
      <NewPayment {...props} />
    </Shell>
  );
}

async function NewPayment({ params, searchParams }: PageProps<"/w/[slug]/purchases/payments/new">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "purchases.finance");
  const sp = await searchParams;
  const supplierId = first(sp.supplier);
  const supplier = supplierId ? await getSupplier(ctx, supplierId) : null;
  const w = `/w/${ctx.shop.slug}`;
  const header = <PageHeader title="Record payment" description={supplier ? `To ${supplier.name}` : "Who did you pay?"} back={{ href: `${w}/purchases/payments`, label: "Supplier payments" }} />;

  if (!supplier) {
    const suppliers = await supplierOptions(ctx, true);
    return (
      <>
        {header}
        <Card className="mt-6 max-w-xl" title="Choose the supplier">
          {suppliers.length === 0 ? (
            <p className="text-sm text-muted">Add a supplier first.</p>
          ) : (
            <ul className="divide-y divide-line">
              {suppliers.map((s) => (
                <li key={s.id} className="py-2.5">
                  <DocLink href={`${w}/purchases/payments/new?supplier=${s.id}`}>{s.name}</DocLink>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </>
    );
  }

  const [summary, today] = await Promise.all([supplierMoney(ctx, supplier.id), shopToday(ctx)]);
  return (
    <>
      {header}
      <FreshAfterSave key={`${supplier.id}:${first(sp.invoice) ?? ""}`}>
        <PaymentForm slug={ctx.shop.slug} supplierId={supplier.id} bills={summary!.bills} today={today} initialBill={first(sp.invoice)} />
      </FreshAfterSave>
    </>
  );
}
