import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { PageHeader, Pagination } from "@/components/inventory/layout";
import { Shell, pageHref } from "@/components/purchases/Shell";
import { ExportMenu, SaveReport } from "@/components/reports/actions";
import { ReportChart } from "@/components/reports/charts";
import { Method, Metrics, ReportFilters, ReportTable, ViewTabs, Warnings, type Options } from "@/components/reports/view";
import { can, requireWorkspace, type WorkspaceContext } from "@/lib/rbac/context";
import { buildReport } from "@/lib/reports/build";
import { reportDef, type ReportDef } from "@/lib/reports/catalog";
import { savedReports } from "@/lib/reports/saved";
import { filterText, type Filters } from "@/lib/reports/scope";
import { first } from "@/lib/search-params";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Supplier } from "@/models/Supplier";

export async function generateMetadata({ params }: PageProps<"/w/[slug]/reports/[report]">): Promise<Metadata> {
  return { title: reportDef((await params).report)?.title ?? "Report", robots: { index: false } };
}

export default function ReportPage(props: PageProps<"/w/[slug]/reports/[report]">) {
  return (
    <Shell>
      <ReportBody {...props} />
    </Shell>
  );
}

/** Choices for the filters a report has. */
async function optionsFor(ctx: WorkspaceContext, def: ReportDef): Promise<Options> {
  const shopId = ctx.shop.id;
  const product = def.filters.includes("product");
  const [categories, brands, suppliers] = await Promise.all([
    product ? Category.find({ shopId }).select("name parentId").collation({ locale: "en" }).sort({ name: 1 }).lean() : [],
    product ? Brand.find({ shopId }).select("name").collation({ locale: "en" }).sort({ name: 1 }).lean() : [],
    def.filters.includes("supplier") && can(ctx, "purchases.view") ? Supplier.find({ shopId }).select("name").collation({ locale: "en" }).sort({ name: 1 }).limit(500).lean() : [],
  ]);
  const names = new Map(categories.map((c) => [String(c._id), c.name]));
  const one = (x: { _id: unknown; name: string }) => ({ value: String(x._id), label: x.name });
  return { categories: categories.map((c) => ({ value: String(c._id), label: c.parentId ? `${names.get(String(c.parentId)) ?? ""}, ${c.name}` : c.name })).sort((a, b) => a.label.localeCompare(b.label)), brands: brands.map(one), suppliers: suppliers.map(one) };
}

async function ReportBody({ params, searchParams }: PageProps<"/w/[slug]/reports/[report]">) {
  const { slug, report: key } = await params;
  const { ctx } = await requireWorkspace(slug);
  if (!reportDef(key)) notFound();
  const sp = await searchParams;
  const built = await buildReport(ctx, key, sp, "screen");
  if (!built) forbidden();
  const { def, scope: s, report, page, pages } = built;
  const savedId = first(sp.saved);
  const [options, saved] = await Promise.all([optionsFor(ctx, def), savedId ? savedReports(ctx) : []]);
  const open = saved.find((x) => x.id === savedId) ?? null;

  const base = `/w/${ctx.shop.slug}/reports/${def.key}`;
  // What a file or saved report needs: exactly the filters in use, dates only for custom periods.
  const filters = Object.fromEntries(Object.entries({ ...s.filters, view: s.view, ...(def.filters.includes("period") ? { period: s.period.key } : {}), ...(s.period.key === "custom" ? { from: s.period.from, to: s.period.to } : { from: "", to: "" }) } satisfies Filters).filter(([, v]) => v)) as Record<string, string>;
  const t = filterText(s);
  const long = report.tables.reduce((n, x) => Math.max(n, x.total ?? 0), 0);
  const charts = report.charts;
  return (
    <>
      <PageHeader
        title={open ? open.name : def.title}
        description={open ? def.title : def.about}
        back={{ href: `/w/${ctx.shop.slug}/reports`, label: "Reports" }}
        actions={
          <>
            <SaveReport slug={ctx.shop.slug} report={def.key} filters={filters} saved={open ? { id: open.id, name: open.name } : null} />
            <ExportMenu slug={ctx.shop.slug} report={def.key} query={new URLSearchParams(filters).toString()} />
          </>
        }
      />
      <ViewTabs s={s} base={base} />
      <ReportFilters s={s} base={base} options={options} saved={open?.id} />
      <p className="mt-4 text-sm text-muted">
        {def.filters.includes("period") ? <strong className="font-semibold text-ink">{t.period}</strong> : <strong className="font-semibold text-ink">As it is now</strong>}, {s.branchLabel.toLowerCase() === "all branches" ? "all branches" : s.branchLabel}
        {t.compared && `. Compared with ${t.compared}`}
      </p>
      <div className="mt-4 grid grid-cols-1 gap-5">
        <Metrics metrics={report.metrics} />
        <Warnings items={report.warnings} />
        {charts.length > 0 && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {charts.map((c) => (
              <ReportChart key={c.id} chart={!c.wide && charts.filter((x) => !x.wide).length === 1 ? { ...c, wide: true } : c} />
            ))}
          </div>
        )}
        {report.tables.map((x) => (
          <ReportTable key={x.id} table={x} s={s} base={base} />
        ))}
        {pages > 1 && <Pagination page={page} pages={pages} total={long} noun={["row", "rows"]} hrefFor={pageHref(base, { ...filters, sort: s.filters.sort, dir: s.filters.dir, saved: open?.id })} />}
        <Method report={report} />
      </div>
    </>
  );
}
