import type { Metadata } from "next";
import { Download } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { FilterForm } from "@/components/inventory/FilterForm";
import { PageHeader, PageSkeleton, Pagination, SubNav, inventoryTabs } from "@/components/inventory/layout";
import { MovementTable } from "@/components/inventory/MovementTable";
import { Container } from "@/components/ui/Container";
import { inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { inventoryAccess } from "@/lib/inventory/access";
import { shopTimeZone } from "@/lib/dashboard/data";
import { ACTIVE_MOVEMENT_TYPES, movementLabel } from "@/lib/inventory/constants";
import { listMovements } from "@/lib/inventory/stock";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";
import { Product } from "@/models/Product";

export const metadata: Metadata = { title: "Stock history", robots: { index: false } };

export default function MovementsPage({ params, searchParams }: PageProps<"/w/[slug]/inventory/movements">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<PageSkeleton rows={8} />}>
          <Movements params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Movements({ params, searchParams }: Pick<PageProps<"/w/[slug]/inventory/movements">, "params" | "searchParams">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const sp = await searchParams;
  const f = {
    branch: first(sp.branch) ?? "",
    product: first(sp.product) ?? "",
    type: first(sp.type) ?? "",
    user: first(sp.user) ?? "",
    from: first(sp.from) ?? "",
    to: first(sp.to) ?? "",
  };
  const timeZone = await shopTimeZone(ctx);
  const [list, product] = await Promise.all([
    listMovements(ctx, { ...f, page: Number(first(sp.page) ?? 1) || 1 }, timeZone),
    /^[a-f0-9]{24}$/i.test(f.product) ? Product.findOne({ _id: f.product, shopId: ctx.shop.id }).select("name articleNumber").lean() : null,
  ]);
  const base = `/w/${ctx.shop.slug}/inventory/movements`;
  const query = (over: Record<string, string | number>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, ...over })) if (v !== "" && !(k === "page" && String(v) === "1")) q.set(k, String(v));
    return q.size ? `${base}?${q}` : base;
  };
  const exportQuery = new URLSearchParams({ type: "movements", ...(f.branch && { branch: f.branch }), ...(f.product && { product: f.product }), ...(f.type && { movement: f.type }), ...(f.user && { user: f.user }), ...(f.from && { from: f.from }), ...(f.to && { to: f.to }) });
  const filtered = Object.values(f).some(Boolean);

  return (
    <>
      <PageHeader
        title="Stock history"
        description="Every change to stock, newest first. Records cannot be edited or deleted; a mistake is put right with a new correction."
        actions={
          can(ctx, "inventory.export") && (
            <a href={`/api/w/${ctx.shop.slug}/inventory/export?${exportQuery}`} download className={secondarySmall}>
              <Download className="size-4" aria-hidden="true" />
              Export CSV
            </a>
          )
        }
      />
      <SubNav label="Inventory sections" current="movements" items={inventoryTabs(ctx.shop.slug, inventoryAccess(ctx))} />

      <FilterForm action={base} className="card mt-5 p-3 sm:p-4">
        {product && <input type="hidden" name="product" value={f.product} />}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {list.scope.branches.length > 1 && (
            <Field label="Branch">
              {(id) => (
                <select id={id} name="branch" defaultValue={f.branch} className={inputClass}>
                  <option value="">All</option>
                  {list.scope.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <Field label="Type">
            {(id) => (
              <select id={id} name="type" defaultValue={f.type} className={inputClass}>
                <option value="">All types</option>
                {ACTIVE_MOVEMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {movementLabel(t)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Done by">
            {(id) => (
              <select id={id} name="user" defaultValue={f.user} className={inputClass}>
                <option value="">Anyone</option>
                {list.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="From">{(id) => <input id={id} type="date" name="from" defaultValue={f.from} className={inputClass} />}</Field>
          <Field label="To">{(id) => <input id={id} type="date" name="to" defaultValue={f.to} className={inputClass} />}</Field>
          <div className="flex items-end gap-2">
            <button type="submit" className={cn(primarySmall, "h-11 flex-1")}>
              Apply
            </button>
            {filtered && (
              <Link href={base} className={cn(secondarySmall, "h-11")}>
                Clear
              </Link>
            )}
          </div>
        </div>
        {product && (
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
            Showing only{" "}
            <span className="font-semibold text-ink">
              {product.articleNumber} {product.name}
            </span>
            <Link href={query({ product: "", page: 1 })} className="font-semibold text-forest-800 hover:underline">
              Show all products
            </Link>
          </p>
        )}
      </FilterForm>

      <section aria-label="Stock movements" className="card mt-5 min-w-0 overflow-hidden">
        <MovementTable rows={list.rows} timeZone={timeZone} slug={ctx.shop.slug} empty={filtered ? "No stock changes match these filters." : "No stock has been recorded yet."} />
      </section>
      <div className="mt-5">
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["change", "changes"]} hrefFor={(page) => query({ page })} />
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = `mf-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-ink-soft">
        {label}
      </label>
      <div className="mt-1">{children(id)}</div>
    </div>
  );
}
