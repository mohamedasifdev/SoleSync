import type { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { FreshAfterSave } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { ExchangeForm } from "@/components/sales/ExchangeForm";
import { catalogOptions } from "@/lib/inventory/catalog";
import { requireWorkspace } from "@/lib/rbac/context";
import { PAY_METHODS } from "@/lib/sales/constants";
import { saleDetail, counterCatalogue } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Exchange goods", robots: { index: false } };

export default function Page(props: PageProps<"/w/[slug]/sales/[saleId]/exchange">) {
  return (
    <Shell>
      <Content {...props} />
    </Shell>
  );
}

async function Content({ params }: PageProps<"/w/[slug]/sales/[saleId]/exchange">) {
  const { slug, saleId } = await params;
  const { ctx } = await requireWorkspace(slug, "returns.operate");
  const data = await saleDetail(ctx, saleId);
  if (!data) notFound();
  if (!data.returnsAllowed) forbidden();
  const { sale: s } = data;
  // Goods come back to the bill's own branch, unless the member is working at another one they may use.
  const branch = ctx.currentBranch ?? ctx.branches.find((b) => b.id === s.branchId);
  if (!branch || s.status === "returned" || s.status === "cancelled") redirect(`/w/${ctx.shop.slug}/sales/${s._id}`);
  const [options, initial] = await Promise.all([catalogOptions(ctx), counterCatalogue(ctx, { branchId: branch.id })]);
  const paidBy = s.payments.find((p) => PAY_METHODS.some((m) => m.value === p.method))?.method ?? "cash";
  return (
    <>
      <PageHeader
        back={{ href: `/w/${ctx.shop.slug}/sales/${s._id}`, label: s.number }}
        title="Exchange goods"
        description={`From ${s.number}${s.customer ? `, ${s.customer.name}` : ""}. Goods come back to ${branch.name}${branch.id === s.branchId ? "" : `; they were sold at ${s.branchName}`}.`}
      />
      <FreshAfterSave key={`${s._id}:${s.updatedAt}`}>
        <ExchangeForm
          slug={ctx.shop.slug}
          saleId={s._id}
          branchId={branch.id}
          filters={{ brands: options.brands.filter((b) => !b.archived), categories: options.categories.filter((c) => !c.archived) }}
          initial={initial}
          defaultMethod={paidBy}
          lines={s.lines.map((l, line) => ({
            line,
            variantId: l.variantId,
            productName: l.productName,
            articleNumber: l.articleNumber,
            colour: l.colour,
            size: l.size,
            quantity: l.quantity,
            returned: s.returned.find((r) => r.line === line)?.quantity ?? 0,
            payablePaise: l.payablePaise,
            taxablePaise: l.taxablePaise,
            cgstPaise: l.cgstPaise,
            sgstPaise: l.sgstPaise,
            igstPaise: l.igstPaise,
          }))}
        />
      </FreshAfterSave>
    </>
  );
}
