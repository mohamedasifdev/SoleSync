import type { Metadata } from "next";
import { Building2, CheckCircle2, PackageSearch, ReceiptText, TrendingUp, TriangleAlert } from "lucide-react";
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
  loadMetrics,
  loadRecentActivity,
  loadTeamSummary,
  quickActionsFor,
  recentDays,
  shopTimeZone,
} from "@/lib/dashboard/data";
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

  const timeZone = await shopTimeZone(ctx);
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
        <MetricStrip metrics={loadMetrics(ctx)} scope={scope.label} />

        {ctx.role === "staff" ? (
          <StaffBody ctx={ctx} />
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
              <Panel id="inventory-alerts" title="Inventory alerts" className="md:col-span-2 xl:col-span-1">
                <EmptyState icon={TriangleAlert} title="No stock tracked yet" needs="inventory">
                  Sizes running low or out of stock will be flagged here.
                </EmptyState>
              </Panel>
            </div>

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
function StaffBody({ ctx }: { ctx: WorkspaceContext }) {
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
      <Panel id="inventory-alerts" title="Stock alerts">
        <EmptyState icon={PackageSearch} title="No stock tracked yet" needs="inventory">
          Sizes running low{branch ? ` at ${branch}` : ""} will be flagged here so you can tell customers before they ask.
        </EmptyState>
      </Panel>
    </div>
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
