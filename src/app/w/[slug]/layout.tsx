import { LogOut } from "lucide-react";
import { Suspense } from "react";
import { logoutAction } from "@/app/actions/auth";
import { BranchSwitcher, WorkspaceNav, WorkspaceSwitcher } from "@/components/workspace/Switchers";
import { Container } from "@/components/ui/Container";
import { DEFAULT_ACCENT } from "@/lib/shop/branding";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { findOwnedWorkspace, listUserWorkspaces } from "@/lib/shop/workspace";

export default function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  return (
    <>
      <Suspense fallback={<div className="h-[7.25rem] border-b border-line bg-white/80" aria-hidden="true" />}>
        <WorkspaceHeader params={params} />
      </Suspense>
      {children}
    </>
  );
}

async function WorkspaceHeader({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // Same checks as every page below (shared per request); a page never relies on this alone.
  const { user, ctx } = await requireWorkspace(slug);
  const [workspaces, owned] = await Promise.all([listUserWorkspaces(user.id), findOwnedWorkspace(user.id)]);
  const current = workspaces.find((w) => w.slug === ctx.shop.slug) ?? {
    slug: ctx.shop.slug,
    displayName: ctx.shop.displayName,
    accentColor: ctx.shop.accentColor,
    logoUrl: ctx.shop.logoUrl,
    role: ctx.role,
  };
  const nav = [
    { href: "", label: "Overview" },
    { href: "/branches", label: "Branches" },
    ...(can(ctx, "members.view") ? [{ href: "/team", label: "Team" }] : []),
  ];

  return (
    <header className="border-b border-line bg-white/80 backdrop-blur-md">
      <div className="h-1" style={{ backgroundColor: ctx.shop.accentColor || DEFAULT_ACCENT }} aria-hidden="true" />
      <Container>
        <div className="flex h-16 items-center justify-between gap-3">
          <div className="min-w-0">
            <WorkspaceSwitcher current={current} workspaces={workspaces} canCreateShop={!owned} isSuperAdmin={user.platformRole === "super_admin"} />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <BranchSwitcher
              slug={ctx.shop.slug}
              branches={ctx.branches.filter((b) => b.status === "active")}
              currentId={ctx.currentBranch?.id ?? null}
            />
            <form action={logoutAction}>
              <button
                type="submit"
                className="inline-flex h-10 items-center gap-2 rounded-full px-3 text-sm font-semibold text-ink-soft transition-colors hover:bg-mint-100 hover:text-forest-900"
              >
                <LogOut className="size-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Log out</span>
              </button>
            </form>
          </div>
        </div>
        <WorkspaceNav slug={ctx.shop.slug} items={nav} />
      </Container>
    </header>
  );
}
