import { ImageIcon, TrendingUp } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Empty, PageHeader } from "@/components/inventory/layout";
import { secondarySmall } from "@/components/workspace/styles";
import { listAlerts } from "@/lib/intelligence/alerts";
import { loadPlan, type Plan } from "@/lib/intelligence/plan";
import { catalogOptions } from "@/lib/inventory/catalog";
import { can, requireWorkspace, type WorkspaceContext } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";
import { Calculate } from "./actions";
import { FreshLine, IntelTabs, PlanFilters, type Choices } from "./parts";

type PageInput = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
export type IntelPage = { ctx: WorkspaceContext; slug: string; plan: Plan; q: { q?: string; branch?: string; category?: string; brand?: string }; sp: Record<string, string | undefined>; choices: Choices; alerts: { open: number; high: number } };

/** What every page of this area needs: who asks, what for, and the plan for exactly that. */
export async function loadIntelPage({ params, searchParams }: PageInput, more: { product?: string } = {}): Promise<IntelPage> {
  const { ctx } = await requireWorkspace((await params).slug, "intelligence.view");
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, first(v)?.trim().slice(0, 100) || undefined]));
  const q = { q: sp.q, branch: sp.branch, category: sp.category, brand: sp.brand };
  const [plan, options, alerts] = await Promise.all([loadPlan(ctx, { branch: q.branch, category: q.category, brand: q.brand, product: more.product }), catalogOptions(ctx), listAlerts(ctx, { limit: 1 })]);
  if (q.q) {
    const words = q.q.toLowerCase().split(/\s+/);
    plan.products = plan.products.filter((p) => words.every((w) => `${p.name} ${p.article} ${p.brand}`.toLowerCase().includes(w)));
  }
  const choices: Choices = {
    categories: options.categories.flatMap((c) => [{ value: c.id, label: c.name }, ...c.subcategories.map((s) => ({ value: s.id, label: `${c.name}, ${s.name}` }))]),
    brands: options.brands.map((b) => ({ value: b.id, label: b.name })),
  };
  return { ctx, slug: ctx.shop.slug, plan, q, sp, choices, alerts: { open: alerts.open, high: alerts.high } };
}

export function IntelFrame({ page, tab, title, description, filters = true, search = true, hidden, children }: { page: IntelPage; tab: string; title: string; description: ReactNode; filters?: boolean; search?: boolean; hidden?: Record<string, string>; children: ReactNode }) {
  const { ctx, slug, plan, q, choices, alerts } = page;
  const { run, running } = plan.fresh;
  const auto = !running && (plan.fresh.ageHours === null || plan.fresh.ageHours >= 20);
  return (
    <>
      <PageHeader
        title={title}
        description={description}
        actions={
          <>
            {can(ctx, "visual.search") && (
              <Link href={`/w/${slug}/visual-search`} className={secondarySmall}>
                <ImageIcon className="size-4" aria-hidden="true" />
                Search by picture
              </Link>
            )}
            {run && <Calculate slug={slug} auto={auto} />}
          </>
        }
      />
      <IntelTabs slug={slug} current={tab} alerts={alerts.open} />
      {!run ? (
        <div className="card mt-6">
          <Empty icon={<TrendingUp className="size-5" aria-hidden="true" />} title={running ? "The first forecast is being calculated" : "No forecast yet"} action={<Calculate slug={slug} auto={auto} first />}>
            SoleSync reads the bills, returns, stock history and purchases of this shop and works out what is likely to sell. It takes a few seconds, runs on this server only, and changes nothing.
          </Empty>
        </div>
      ) : (
        <>
          {filters && <PlanFilters action={`/w/${slug}/intelligence${tab === "overview" ? "" : `/${tab}`}`} plan={plan} choices={choices} q={q} search={search} hidden={hidden} />}
          <FreshLine plan={plan} />
          <div className="mt-5 grid grid-cols-1 gap-5">{children}</div>
        </>
      )}
    </>
  );
}
