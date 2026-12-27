import { Suspense, type ReactNode } from "react";
import { AssistantLauncher } from "@/components/assistant/Launcher";
import { OfflineIndicator } from "@/components/offline/Indicator";
import { InstallBanner } from "@/components/pwa/InstallApp";
import { MobileNav, Sidebar } from "@/components/workspace/shell/Sidebar";
import { NotificationsMenu, ProfileMenu } from "@/components/workspace/shell/TopMenus";
import { BranchSwitcher, WorkspaceSwitcher } from "@/components/workspace/Switchers";
import { Container } from "@/components/ui/Container";
import { loadNotifications } from "@/lib/dashboard/data";
import { navFor } from "@/lib/dashboard/modules";
import { DEFAULT_ACCENT } from "@/lib/shop/branding";
import { offlineSettings } from "@/lib/offline/settings";
import { aiSettings, closedFor } from "@/lib/ai/access";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { findOwnedWorkspace, listUserWorkspaces } from "@/lib/shop/workspace";

/**
 * The workspace shell: module sidebar (a drawer below lg) and a top bar with
 * the workspace, branch, notifications and account menus. Navigation is
 * built from the member's role on the server; each page still enforces its
 * own permission, so a hidden link is never the only check.
 */
export default function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={<div className="sticky top-0 hidden h-dvh w-64 shrink-0 bg-forest-950 lg:block" aria-hidden="true" />}>
        <WorkspaceSidebar params={params} />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={<TopBarFrame />}>
          <WorkspaceTopBar params={params} />
        </Suspense>
        {children}
        <div className="contents print:hidden">
          <Suspense fallback={null}>
            <InstallBanner />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

async function WorkspaceSidebar({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug);
  return <Sidebar slug={ctx.shop.slug} items={navFor(ctx.permissions)} />;
}

function TopBarFrame({ accent, children }: { accent?: string; children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/85 backdrop-blur-md print:hidden">
      <div className="h-1" style={{ backgroundColor: accent || DEFAULT_ACCENT }} aria-hidden="true" />
      <Container>
        <div className="flex h-16 items-center gap-2 sm:gap-3">{children}</div>
      </Container>
    </header>
  );
}

async function WorkspaceTopBar({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // Same per-request lookup as the page below; the page never relies on this alone.
  const { user, ctx } = await requireWorkspace(slug);
  const [workspaces, owned, notifications, offline, ai] = await Promise.all([listUserWorkspaces(user.id), findOwnedWorkspace(user.id), loadNotifications(ctx), offlineSettings(ctx.shop.id), aiSettings(ctx.shop.id)]);
  const assistant = !closedFor(ctx, ai);
  const current = workspaces.find((w) => w.slug === ctx.shop.slug) ?? {
    slug: ctx.shop.slug,
    displayName: ctx.shop.displayName,
    accentColor: ctx.shop.accentColor,
    logoUrl: ctx.shop.logoUrl,
    role: ctx.role,
  };

  return (
    <TopBarFrame accent={ctx.shop.accentColor}>
      <MobileNav slug={ctx.shop.slug} items={navFor(ctx.permissions)} />
      <div className="min-w-0 flex-1">
        <WorkspaceSwitcher current={current} workspaces={workspaces} canCreateShop={!owned} isSuperAdmin={user.platformRole === "super_admin"} />
      </div>
      <BranchSwitcher slug={ctx.shop.slug} branches={ctx.branches.filter((b) => b.status === "active")} currentId={ctx.currentBranch?.id ?? null} />
      <OfflineIndicator slug={ctx.shop.slug} shopId={String(ctx.shop.id)} userId={ctx.userId} branchId={ctx.currentBranch?.id ?? null} enabled={can(ctx, "offline.use") && offline.enabled} />
      {assistant && <AssistantLauncher slug={ctx.shop.slug} />}
      <NotificationsMenu items={notifications} />
      <ProfileMenu name={user.name} email={user.email} role={ctx.role} slug={ctx.shop.slug} isSuperAdmin={user.platformRole === "super_admin"} />
    </TopBarFrame>
  );
}
