import type { Metadata } from "next";
import { Building2, CheckCircle2, PackageSearch, ReceiptText, TrendingUp, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PanelBoundary } from "@/components/workspace/dashboard/PanelBoundary";
import {
  ActivityList,
  BranchTable,
  EmptyState,
  InsightsPreview,
  MetricStrip,
  Panel,
  PanelSkeleton,
  QuickActions,
  SalesChartEmpty,
  TeamSummaryView,
} from "@/components/workspace/dashboard/parts";
import { RoleBadge } from "@/components/workspace/ui";
import { Container } from "@/components/ui/Container";
import {
  dashboardScope,
  loadBranchOverview,
  loadInventoryHeadline,
  loadMetrics,
  loadRecentActivity,
  loadTeamSummary,
  quickActionsFor,
  recentDays,
  shopTimeZone,
  type InventoryHeadline,
} from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { purchaseHeadline } from "@/lib/purchases/queries";
import { can, requireWorkspace, type WorkspaceContext } from "@/lib/rbac/context";
import { ROLE_LABELS } from "@/lib/rbac/permissions";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Dashboard", robots: { index: false } };

export default function DashboardPage({ params, searchParams }: PageProps<"/w/[slug]">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<DashboardSkeleton />}>
          <Dashboard params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Dashboard({ params, searchParams }: Pick<PageProps<"/w/[slug]">, "params" | "searchParams">) {
  const { slug } = await params;
  const { user, ctx } = await requireWorkspace(slug);
  const query = await searchParams;
  const welcome = first(query.welcome) === "1";
  const joined = first(query.joined) === "1";

  const [timeZone, stock] = await Promise.all([shopTimeZone(ctx), loadInventoryHeadline(ctx)]);
  const scope = dashboardScope(ctx);
  const today = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone }).format(new Date());
  const seesSales = can(ctx, "reports.all") || can(ctx, "reports.branch");

  return (
    <>
      {(welcome || joined) && (
        <div role="status" className="mb-6 flex items-start gap-3 rounded-2xl bg-forest-900 p-5 text-white sm:items-center sm:p-6">
          <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-mint-400 sm:mt-0" aria-hidden="true" />
          <div>
            <p className="font-bold">{joined ? `Welcome to ${ctx.shop.displayName}` : "Your workspace is ready"}</p>
            <p className="text-sm text-white/75">
              {joined ? `You joined as ${ROLE_LABELS[ctx.role]}.` : `${ctx.shop.displayName} is set up with its first branch and you as the owner.`}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-sm text-muted">
            <time dateTime={new Date().toISOString()}>{today}</time>
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-balance text-ink sm:text-3xl">
            {ctx.role === "staff" ? `Hello, ${firstName(user.name)}` : "Dashboard"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink ring-1 ring-line">
            <Building2 className="size-3.5 text-forest-800" aria-hidden="true" />
            Showing {scope.label === "All branches" ? "all branches" : scope.label}
          </span>
          <RoleBadge role={ctx.role} />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5">
        <MetricStrip metrics={loadMetrics(ctx, stock)} scope={scope.label} />

        {ctx.role === "staff" ? (
          <StaffBody ctx={ctx} stock={stock} />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {seesSales && (
                <Panel id="sales" title="Sales performance" meta="Last 7 days" className="lg:col-span-2">
                  <SalesChartEmpty days={recentDays(timeZone)} />
                </Panel>
              )}
              <Panel id="actions" title="Quick actions">
                <QuickActions actions={quickActionsFor(ctx)} />
              </Panel>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              <Panel id="transactions" title="Recent transactions">
                <EmptyState icon={ReceiptText} title="No bills yet" needs="billing">
                  Bills from {scope.label === "All branches" ? "every branch" : scope.label} will be listed here as they are made.
                </EmptyState>
              </Panel>
              {seesSales && (
                <Panel id="top-products" title="Top-selling products">
                  <EmptyState icon={TrendingUp} title="Nothing sold yet" needs="billing">
                    Your best sellers, by pairs sold, will rank here once sales are recorded.
                  </EmptyState>
                </Panel>
              )}
              <StockAlerts ctx={ctx} stock={stock} title="Inventory alerts" className="md:col-span-2 xl:col-span-1" />
            </div>

            {can(ctx, "purchases.view") && (
              <PanelBoundary title="Purchases">
                <Suspense fallback={<PanelSkeleton lines={2} />}>
                  <PurchasePanel ctx={ctx} />
                </Suspense>
              </PanelBoundary>
            )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {seesSales && (
                <PanelBoundary title={ctx.role === "owner" ? "Branch performance" : "Your branches"}>
                  <Suspense fallback={<PanelSkeleton className="lg:col-span-2" lines={4} />}>
                    <BranchPanel ctx={ctx} />
                  </Suspense>
                </PanelBoundary>
              )}
              {can(ctx, "members.view") && (
                <div className="grid min-w-0 grid-cols-1 content-start gap-5">
                  <PanelBoundary title="Team">
                    <Suspense fallback={<PanelSkeleton lines={4} />}>
                      <TeamPanel ctx={ctx} />
                    </Suspense>
                  </PanelBoundary>
                  {can(ctx, "audit.view") && (
                    <PanelBoundary title="Recent activity">
                      <Suspense fallback={<PanelSkeleton lines={4} />}>
                        <ActivityPanel ctx={ctx} timeZone={timeZone} />
                      </Suspense>
                    </PanelBoundary>
                  )}
                </div>
              )}
            </div>

            {seesSales && <InsightsPreview />}
          </>
        )}
      </div>
    </>
  );
}

/** Cashier / staff: their counter work only. No revenue, team or business-wide figures. */
function StaffBody({ ctx, stock }: { ctx: WorkspaceContext; stock: InventoryHeadline | null }) {
  const branch = ctx.currentBranch?.name;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <Panel id="actions" title="Quick actions">
        <QuickActions actions={quickActionsFor(ctx)} />
      </Panel>
      <Panel id="transactions" title="Your recent bills">
        <EmptyState icon={ReceiptText} title="No bills yet" needs="billing">
          Bills you make{branch ? ` at ${branch}` : ""} will be listed here.
        </EmptyState>
      </Panel>
      <StockAlerts ctx={ctx} stock={stock} title="Stock alerts" />
    </div>
  );
}

/** Sizes at or below their alert level, within the dashboard's branches. */
function StockAlerts({ ctx, stock, title, className }: { ctx: WorkspaceContext; stock: InventoryHeadline | null; title: string; className?: string }) {
  const base = `/w/${ctx.shop.slug}`;
  const names = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const many = dashboardScope(ctx).branchIds.length > 1;
  const href = can(ctx, "inventory.manage") ? `${base}/inventory` : `${base}/products?stock=low`;
  if (!stock || stock.products === 0) {
    return (
      <Panel id="inventory-alerts" title={title} className={className}>
        <EmptyState icon={PackageSearch} title="No products yet">
          {can(ctx, "products.manage") ? "Add your first product and its opening stock; sizes running low will be flagged here." : "Sizes running low will be flagged here once products are added."}
        </EmptyState>
      </Panel>
    );
  }
  if (stock.alerts.length === 0) {
    return (
      <Panel id="inventory-alerts" title={title} className={className}>
        <EmptyState icon={CheckCircle2} title="Nothing running low">
          No size is at or below its alert level{many ? " in any branch" : ""}.
        </EmptyState>
      </Panel>
    );
  }
  return (
    <Panel id="inventory-alerts" title={title} meta={`${stock.low} ${stock.low === 1 ? "size" : "sizes"} low`} action={{ label: "View stock", href }} className={className}>
      <ul className="-mx-1 divide-y divide-line">
        {stock.alerts.map((a, i) => (
          <li key={i}>
            <Link href={`${base}/products/${a.productId}`} className="flex items-center gap-3 rounded-lg px-1 py-2.5 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
              <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">{a.productName}</span>
                <span className="block truncate text-xs text-muted">
                  {a.articleNumber}, {a.colour}, size {a.size}
                  {many ? `, ${names.get(a.branchId) ?? "Branch"}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-right text-sm font-semibold text-ink tabular-nums">
                {a.quantity} left
                <span className="block text-[11px] font-normal text-muted">alert at {a.threshold}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

async function BranchPanel({ ctx }: { ctx: WorkspaceContext }) {
  const branches = (await loadBranchOverview(ctx)) ?? [];
  const owner = ctx.role === "owner";
  return (
    <Panel
      id="branches"
      title={owner ? "Branch performance" : "Your branches"}
      action={{ label: owner ? "Manage branches" : "View branches", href: `/w/${ctx.shop.slug}/branches` }}
      className="lg:col-span-2 lg:self-start"
    >
      <BranchTable branches={branches} />
      <p className="mt-4 text-xs text-muted">Sales by branch start once Billing / POS is available.</p>
    </Panel>
  );
}

/** Deliveries awaited and, for the owner, what is owed to suppliers. */
async function PurchasePanel({ ctx }: { ctx: WorkspaceContext }) {
  const p = await purchaseHeadline(ctx);
  if (!p) return null;
  const figures = [
    { label: "Orders awaiting delivery", value: String(p.open), bad: false },
    ...(p.outstanding === null
      ? []
      : [
          { label: "To pay suppliers", value: formatPaise(p.outstanding), bad: false },
          { label: `Overdue (${p.overdueCount} ${p.overdueCount === 1 ? "invoice" : "invoices"})`, value: formatPaise(p.overdueTotal), bad: p.overdueCount! > 0 },
        ]),
  ];
  return (
    <Panel id="purchases" title="Purchases" action={{ label: "View purchases", href: `/w/${ctx.shop.slug}/purchases` }}>
      <dl className="grid gap-4 sm:grid-cols-3">
        {figures.map((f) => (
          <div key={f.label}>
            <dt className="text-sm text-muted">{f.label}</dt>
            <dd className={`mt-0.5 text-2xl font-bold tabular-nums ${f.bad ? "text-critical" : "text-ink"}`}>{f.value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

async function TeamPanel({ ctx }: { ctx: WorkspaceContext }) {
  const team = await loadTeamSummary(ctx);
  if (!team) return null;
  return (
    <Panel id="team" title="Team" action={{ label: can(ctx, "members.manage") ? "Manage team" : "View team", href: `/w/${ctx.shop.slug}/team` }}>
      <TeamSummaryView team={team} />
    </Panel>
  );
}

async function ActivityPanel({ ctx, timeZone }: { ctx: WorkspaceContext; timeZone: string }) {
  const rows = (await loadRecentActivity(ctx, 5)) ?? [];
  return (
    <Panel id="activity" title="Recent activity" action={rows.length ? { label: "View all", href: `/w/${ctx.shop.slug}/activity` } : undefined}>
      <ActivityList rows={rows} timeZone={timeZone} empty="Changes to your team and branches will appear here." />
    </Panel>
  );
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard">
      <div className="h-4 w-40 animate-pulse rounded bg-white/70" />
      <div className="mt-2 h-8 w-56 animate-pulse rounded-lg bg-white/70" />
      <div className="mt-6 grid grid-cols-1 gap-5">
        <div className="h-36 animate-pulse rounded-3xl bg-white/70" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="h-72 animate-pulse rounded-3xl bg-white/70 lg:col-span-2" />
          <div className="h-72 animate-pulse rounded-3xl bg-white/70" />
        </div>
        <div className="grid gap-5 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-48 animate-pulse rounded-3xl bg-white/70" />
          ))}
        </div>
      </div>
    </div>
  );
}
