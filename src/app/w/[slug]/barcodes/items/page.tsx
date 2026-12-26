import { Barcode } from "lucide-react";
import type { Metadata } from "next";
import { ItemTable } from "@/components/barcodes/ItemTable";
import { Empty, PageHeader, Pagination, SubNav, barcodeTabs } from "@/components/inventory/layout";
import { Filters, Shell, pageHref } from "@/components/purchases/Shell";
import { requireBarcodes } from "@/lib/barcodes/access";
import { cleanScan } from "@/lib/barcodes/codes";
import { HAVE_OPTIONS, categoryAndBrandNames, listBarcodeVariants } from "@/lib/barcodes/overview";
import { catalogOptions } from "@/lib/inventory/catalog";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Barcode items", robots: { index: false } };

export default function BarcodeItemsPage(props: PageProps<"/w/[slug]/barcodes/items">) {
  return (
    <Shell>
      <Items {...props} />
    </Shell>
  );
}

async function Items({ params, searchParams }: PageProps<"/w/[slug]/barcodes/items">) {
  const { slug } = await params;
  const { ctx, access } = await requireBarcodes(slug);
  const sp = await searchParams;
  const f = Object.fromEntries((["q", "category", "brand", "size", "colour", "branch", "have", "status"] as const).map((k) => [k, (first(sp[k]) ?? "").slice(0, 80)])) as Record<"q" | "category" | "brand" | "size" | "colour" | "branch" | "have" | "status", string>;
  const link = access.manage ? cleanScan(first(sp.link) ?? "").slice(0, 48) : "";
  const [list, categories, options] = await Promise.all([listBarcodeVariants(ctx, { ...f, page: Number(first(sp.page)) || 1 }), categoryAndBrandNames(ctx), catalogOptions(ctx)]);
  const base = `/w/${ctx.shop.slug}/barcodes/items`;
  const branches = ctx.branches.filter((b) => b.status === "active");
  return (
    <>
      <PageHeader title="Items and their barcodes" description={link ? undefined : "Choose items to print labels for, or open one to see its codes."} />
      <SubNav label="Barcode sections" current="items" items={barcodeTabs(ctx.shop.slug, access)} />
      {link && (
        <p className="mt-5 rounded-2xl bg-mint-100 px-4 py-3 text-sm text-forest-800">
          Find the item for barcode <span className="font-mono font-bold">{link}</span> and choose “Link here”.
        </p>
      )}
      <Filters
        key={JSON.stringify(f)}
        action={base}
        q={f.q}
        placeholder="Name, article, SKU or barcode"
        hidden={link ? { link } : undefined}
        texts={[
          { name: "size", label: "Size", value: f.size },
          { name: "colour", label: "Colour", value: f.colour },
        ]}
        selects={[
          { name: "have", label: "Barcode", value: f.have, options: HAVE_OPTIONS },
          { name: "category", label: "Category", value: f.category, options: [{ value: "", label: "All categories" }, ...categories] },
          { name: "brand", label: "Brand", value: f.brand, options: [{ value: "", label: "All brands" }, ...options.brands.map((b) => ({ value: b.id, label: b.name }))] },
          { name: "branch", label: "Branch", value: f.branch, options: [{ value: "", label: "Any stock" }, ...branches.map((b) => ({ value: b.id, label: `In stock at ${b.name}` }))] },
          {
            name: "status",
            label: "Product status",
            value: f.status,
            options: [
              { value: "", label: "Active products" },
              { value: "inactive", label: "Inactive products" },
              { value: "archived", label: "Archived products" },
              { value: "all", label: "Every product" },
            ],
          },
        ]}
      />
      <section aria-label="Items" className="card mt-4 min-w-0 overflow-hidden">
        {list.rows.length === 0 ? (
          <Empty icon={<Barcode className="size-6" aria-hidden="true" />} title="No items match">
            Try fewer filters, or another spelling.
          </Empty>
        ) : (
          <ItemTable slug={ctx.shop.slug} rows={list.rows} total={list.total} filters={f} can={access} link={link} />
        )}
      </section>
      <div className="mt-4 pb-20">
        <Pagination page={list.page} pages={list.pages} total={list.total} noun={["item", "items"]} hrefFor={pageHref(base, { ...f, link })} />
      </div>
    </>
  );
}
