import type { Metadata } from "next";
import { Building2, CheckCircle2, PackageSearch, ReceiptText, TriangleAlert } from "lucide-react";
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
  TeamSummaryView,
} from "@/components/workspace/dashboard/parts";
import { RoleBadge } from "@/components/workspace/ui";
import { Container } from "@/components/ui/Container";
import { aiSettings, mayUseVoice } from "@/lib/ai/access";
import {
  dashboardScope,
  loadBranchOverview,
  loadInventoryHeadline,
  loadSales,
  metricsFor,
  loadRecentActivity,
  loadTeamSummary,
  quickActionsFor,
  shopTimeZone,
  type InventoryHeadline,
  type SalesOverview,
} from "@/lib/dashboard/data";
import { monthOverview } from "@/lib/dashboard/month";
import { formatPaise } from "@/lib/inventory/constants";
import { DayChart } from "@/components/sales/DayChart";
import { MethodList, RankList, SalesStatement } from "@/components/sales/figures";
import { SalePill, when } from "@/components/sales/shared";
import { todayIn } from "@/lib/purchases/constants";
import { billingSetup, mayTakeReturns } from "@/lib/sales/common";
import { myDay, recentSales, salesFigures } from "@/lib/sales/queries";
import { purchaseHeadline } from "@/lib/purchases/queries";
import { can, requireWorkspace, type WorkspaceContext } from "@/lib/rbac/context";
import { ROLE_LABELS } from "@/lib/rbac/permissions";
import { first } from "@/lib/search-params";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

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

  const timeZone = await shopTimeZone(ctx);
  const day = todayIn(timeZone);
  const scope = dashboardScope(ctx);
  const [stock, sales, mine, bills, takesReturns, speaks] = await Promise.all([
    loadInventoryHeadline(ctx),
    loadSales(ctx, day),
    ctx.role === "staff" ? myDay(ctx, day) : null,
    recentSales(ctx, scope.branchIds),
    ctx.role === "staff" ? billingSetup(ctx).then((s) => mayTakeReturns(ctx, s.settings)) : true,
    aiSettings(ctx.shop.id).then((s) => mayUseVoice(ctx, s)),
  ]);
  const today = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone }).format(new Date());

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
        <MetricStrip metrics={metricsFor(ctx, stock, sales, mine)} scope={scope.label} />

        {ctx.role === "staff" ? (
          <StaffBody ctx={ctx} speaks={speaks} takesReturns={takesReturns} stock={stock} bills={<RecentBills ctx={ctx} bills={bills} timeZone={timeZone} />} />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {sales && (
                <Panel id="sales" title="Sales performance" meta="Last 14 days" action={{ label: "Reports", href: `/w/${ctx.shop.slug}/reports` }} className="lg:col-span-2">
                  <DayChart days={sales.month.days.slice(-14)} />
                </Panel>
              )}
              <Panel id="actions" title="Quick actions">
                <QuickActions actions={quickActionsFor(ctx, true, speaks)} />
              </Panel>
            </div>

            {sales && <TodayPanels ctx={ctx} sales={sales} />}

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <Panel id="transactions" title="Recent bills" action={{ label: "All sales", href: `/w/${ctx.shop.slug}/sales` }}>
                <RecentBills ctx={ctx} bills={bills} timeZone={timeZone} />
              </Panel>
              <StockAlerts ctx={ctx} stock={stock} title="Inventory alerts" />
            </div>

            <PanelBoundary title="This month">
              <Suspense fallback={<PanelSkeleton lines={3} />}>
                <MonthPanels ctx={ctx} />
              </Suspense>
            </PanelBoundary>

            {can(ctx, "purchases.view") && (
              <PanelBoundary title="Purchases">
                <Suspense fallback={<PanelSkeleton lines={2} />}>
                  <PurchasePanel ctx={ctx} />
                </Suspense>
              </PanelBoundary>
            )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {sales && (
                <PanelBoundary title={ctx.role === "owner" ? "Branch performance" : "Your branches"}>
                  <Suspense fallback={<PanelSkeleton className="lg:col-span-2" lines={4} />}>
                    <BranchPanel ctx={ctx} sales={sales} />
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

            {sales && <InsightsPreview />}
          </>
        )}
      </div>
    </>
  );
}

/** Cashier / staff: their counter work only. No revenue, team or business-wide figures. */
function StaffBody({ ctx, stock, bills, takesReturns, speaks }: { ctx: WorkspaceContext; speaks: boolean; takesReturns: boolean; stock: InventoryHeadline | null; bills: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <Panel id="actions" title="Quick actions">
        <QuickActions actions={quickActionsFor(ctx, takesReturns, speaks)} />
      </Panel>
      <Panel id="transactions" title="Your recent bills" action={{ label: "All your bills", href: `/w/${ctx.shop.slug}/sales` }}>
        {bills}
      </Panel>
      <StockAlerts ctx={ctx} stock={stock} title="Stock alerts" />
    </div>
  );
}

/** The day's money, how it was paid, and what has been selling over the last 30 days. */
function TodayPanels({ ctx, sales: { today, month } }: { ctx: WorkspaceContext; sales: SalesOverview }) {
  const summary = `/w/${ctx.shop.slug}/sales/summary${ctx.role === "owner" || !ctx.currentBranch ? "" : `?branch=${ctx.currentBranch.id}`}`;
  return (
    <>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Panel id="today" title="Today" action={{ label: "Daily summary", href: summary }} className="lg:col-span-2">
          <SalesStatement f={today} />
        </Panel>
        <Panel id="methods" title="Payments today" meta={today.bills ? `Average bill ${formatPaise(today.averagePaise)}` : undefined}>
          <MethodList methods={today.methods} />
        </Panel>
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <Panel id="top-products" title="Top products" meta="Last 30 days">
          <RankList rows={month.topProducts} />
        </Panel>
        <Panel id="top-sizes" title="Top sizes" meta="Last 30 days">
          <RankList rows={month.topSizes} sizes money={false} />
        </Panel>
        <Panel id="top-colours" title="Top colours" meta="Last 30 days">
          <RankList rows={month.topColours} money={false} />
        </Panel>
      </div>
    </>
  );
}

function RecentBills({ ctx, bills, timeZone }: { ctx: WorkspaceContext; bills: Awaited<ReturnType<typeof recentSales>>; timeZone: string }) {
  if (!bills.length) {
    return (
      <EmptyState icon={ReceiptText} title="No bills yet">
        Bills are listed here as they are made.
      </EmptyState>
    );
  }
  const many = dashboardScope(ctx).branchIds.length > 1;
  return (
    <ul className="-mx-1 divide-y divide-line">
      {bills.map((b) => (
        <li key={b._id}>
          <Link href={`/w/${ctx.shop.slug}/sales/${b._id}`} className="flex items-center justify-between gap-3 rounded-lg px-1 py-2.5 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{b.number}</span>
              <span className="block truncate text-xs text-muted">
                {b.customer?.name ?? "Walk-in"}, {when(b.createdAt, timeZone)}
                {many ? `, ${b.branchName}` : ""}
              </span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-0.5">
              <span className="text-sm font-semibold text-ink tabular-nums">{formatPaise(b.totals.totalPaise)}</span>
              {b.status !== "completed" && <SalePill kind={b.status} />}
            </span>
          </Link>
        </li>
      ))}
    </ul>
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

async function BranchPanel({ ctx, sales }: { ctx: WorkspaceContext; sales: SalesOverview }) {
  // The rest of a manager's dashboard covers the branch they are working at; this panel covers all of theirs.
  const covered = sales.today.branches.length === ctx.branches.length;
  const [rows, day] = await Promise.all([loadBranchOverview(ctx), covered ? sales.today : salesFigures(ctx, { from: sales.today.days[0].date, to: sales.today.days[0].date }, ctx.branches.map((b) => b.id))]);
  const branches = rows ?? [];
  const today = new Map(day.branches.map((b) => [b.id, b.netPaise]));
  const owner = ctx.role === "owner";
  return (
    <Panel
      id="branches"
      title={owner ? "Branch performance" : "Your branches"}
      action={{ label: owner ? "Manage branches" : "View branches", href: `/w/${ctx.shop.slug}/branches` }}
      className="lg:col-span-2 lg:self-start"
    >
      <BranchTable branches={branches} today={today} />
    </Panel>
  );
}

/** The month's costs and profit as the reports show them, and differences found by stock counts. */
async function MonthPanels({ ctx }: { ctx: WorkspaceContext }) {
  const { money, expenses, operating, counts } = await monthOverview(ctx);
  const base = `/w/${ctx.shop.slug}`;
  const amount = (n: number | null) => (n === null ? "Not known" : formatPaise(n));
  const figures = [
    ...(money
      ? [
          { label: "Sales without GST", value: amount(money.revenue) },
          { label: "Cost of goods sold", value: amount(money.cost) },
          { label: "Gross profit", value: amount(money.profit), strong: true },
        ]
      : []),
    ...(expenses ? [{ label: "Running costs", value: amount(expenses.running) }] : []),
    ...(money && expenses ? [{ label: "Operating profit", value: amount(operating), strong: true }] : []),
  ];
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
      {figures.length > 0 && (
        <Panel id="month" title={money ? "Profit this month" : "Expenses this month"} action={money ? { label: "Full report", href: `${base}/reports/profit` } : { label: "Expenses", href: `${base}/expenses` }}>
          <dl className="grid gap-2.5 text-sm">
            {figures.map((f) => (
              <div key={f.label} className="flex items-baseline justify-between gap-4">
                <dt className={"strong" in f ? "font-semibold text-ink" : "text-ink-soft"}>{f.label}</dt>
                <dd className={`text-ink tabular-nums ${"strong" in f ? "font-bold" : "font-medium"}`}>{f.value}</dd>
              </div>
            ))}
          </dl>
          {Boolean(money?.missing) && <p className="mt-3 text-xs text-warning">{`${money!.missing} ${money!.missing === 1 ? "pair was" : "pairs were"} billed without a known cost, so profit covers only the rest.`}</p>}
          {Boolean(expenses?.pending) && (
            <Link href={`${base}/expenses?status=pending`} className="mt-3 inline-block text-xs font-semibold text-forest-800 hover:underline">
              {formatPaise(expenses!.pending)} of expenses is waiting for approval
            </Link>
          )}
        </Panel>
      )}
      <Panel id="count-differences" title="Stock count differences" meta="Latest counts" action={{ label: "All counts", href: `${base}/inventory/counts` }}>
        {counts.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="No differences to look at">
            When a stock count does not match the books, it is listed here.
          </EmptyState>
        ) : (
          <ul className="-mx-1 divide-y divide-line">
            {counts.map((c) => (
              <li key={c.id}>
                <Link href={`${base}/inventory/counts/${c.id}`} className="flex items-center justify-between gap-3 rounded-lg px-1 py-2.5 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">{c.number}</span>
                    <span className="block truncate text-xs text-muted">
                      {c.branch}, {c.waiting ? "waiting for approval" : "stock corrected"}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-sm text-ink tabular-nums">{[c.missing ? `${c.missing} missing` : "", c.excess ? `${c.excess} extra` : ""].filter(Boolean).join(", ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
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
          <LoadingPanel label="Loading dashboard" className="h-72 lg:col-span-2" />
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
