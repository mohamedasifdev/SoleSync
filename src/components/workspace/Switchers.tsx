"use client";

import { Building2, Check, ChevronsUpDown, Loader2, Plus, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { selectBranchAction } from "@/app/actions/workspace";
import { ShopLogo } from "@/components/onboarding/ShopLogo";
import { LogoMark } from "@/components/ui/Logo";
import { cn } from "@/lib/cn";
import { ROLE_LABELS, type Role } from "@/lib/rbac/permissions";
import { Notice, Popover, useRunner } from "./ui";

type Workspace = { slug: string; displayName: string; accentColor: string; logoUrl: string | null; role: Role };

/** The shop's identity, doubling as the switcher between the user's workspaces. */
export function WorkspaceSwitcher({
  current,
  workspaces,
  canCreateShop,
  isSuperAdmin,
}: {
  current: Workspace;
  workspaces: Workspace[];
  canCreateShop: boolean;
  isSuperAdmin: boolean;
}) {
  const identity = (open?: boolean) => (
    <span className="flex min-w-0 items-center gap-3 rounded-xl p-1 pe-2 transition-colors hover:bg-mint-50">
      <ShopLogo name={current.displayName} logoUrl={current.logoUrl} accent={current.accentColor} size="sm" />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span className="truncate leading-tight font-bold text-ink">{current.displayName}</span>
          {open !== undefined && <ChevronsUpDown className="size-3.5 shrink-0 text-muted" aria-hidden="true" />}
        </span>
        <span className="flex items-center gap-1 text-[11px] whitespace-nowrap text-muted">
          Powered by <LogoMark className="h-3.5!" />
          <span className="font-bold tracking-tight text-ink">
            Sole<span className="text-mint-600">Sync</span>
          </span>
        </span>
      </span>
    </span>
  );

  const others = workspaces.filter((w) => w.slug !== current.slug);
  if (others.length === 0 && !canCreateShop && !isSuperAdmin) return identity();

  return (
    <Popover label={`Switch workspace. Current: ${current.displayName}`} trigger={(open) => identity(open)}>
      {(close) => (
        <div>
          <p className="px-2 pt-1 pb-2 text-xs font-semibold tracking-wide text-muted uppercase">Your workspaces</p>
          <ul className="space-y-0.5">
            {workspaces.map((w) => {
              const active = w.slug === current.slug;
              return (
                <li key={w.slug}>
                  <Link
                    href={`/w/${w.slug}`}
                    onClick={close}
                    aria-current={active ? "page" : undefined}
                    className={cn("flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-mint-50", active && "bg-mint-50")}
                  >
                    <ShopLogo name={w.displayName} logoUrl={w.logoUrl} accent={w.accentColor} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{w.displayName}</span>
                      <span className="block text-xs text-muted">{ROLE_LABELS[w.role]}</span>
                    </span>
                    {active && <Check className="size-4 text-forest-900" aria-hidden="true" />}
                  </Link>
                </li>
              );
            })}
          </ul>
          {(canCreateShop || isSuperAdmin) && <div className="my-2 h-px bg-line" />}
          {canCreateShop && (
            <Link href="/onboarding" onClick={close} className="flex items-center gap-3 rounded-xl p-2 text-sm font-semibold text-forest-800 hover:bg-mint-50">
              <span className="flex size-9 items-center justify-center rounded-xl bg-mint-100">
                <Plus className="size-4" aria-hidden="true" />
              </span>
              Create your own shop
            </Link>
          )}
          {isSuperAdmin && (
            <Link href="/admin" onClick={close} className="flex items-center gap-3 rounded-xl p-2 text-sm font-semibold text-forest-800 hover:bg-mint-50">
              <span className="flex size-9 items-center justify-center rounded-xl bg-mint-100">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </span>
              Platform admin
            </Link>
          )}
        </div>
      )}
    </Popover>
  );
}

type Branch = { id: string; name: string; code: string; isMain: boolean };

/** Chooses the branch the member is working in. The server re-checks access. */
export function BranchSwitcher({ slug, branches, currentId }: { slug: string; branches: Branch[]; currentId: string | null }) {
  const { pending, result, run } = useRunner();
  const current = branches.find((b) => b.id === currentId);
  if (!current) {
    return <span className="rounded-full bg-warning-soft px-3 py-1.5 text-xs font-semibold text-warning">No branch assigned</span>;
  }
  const trigger = (
    <span className="flex items-center gap-2 rounded-full bg-white px-2.5 py-1.5 text-sm font-semibold text-ink ring-1 ring-line transition-colors hover:bg-mint-50 sm:px-3">
      {pending ? <Loader2 className="size-4 animate-spin text-muted" aria-hidden="true" /> : <Building2 className="size-4 text-forest-800" aria-hidden="true" />}
      <span className="sr-only max-w-36 truncate sm:not-sr-only">{current.name}</span>
      {branches.length > 1 && <ChevronsUpDown className="hidden size-3.5 text-muted sm:block" aria-hidden="true" />}
    </span>
  );
  if (branches.length === 1) return <span title={`Your branch: ${current.name}`}>{trigger}</span>;
  return (
    <div>
      <Popover align="end" label={`Switch branch. Current: ${current.name}`} trigger={() => trigger}>
        {(close) => (
          <div>
            <p className="px-2 pt-1 pb-2 text-xs font-semibold tracking-wide text-muted uppercase">Your branches</p>
            <ul className="space-y-0.5">
              {branches.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      close();
                      if (b.id !== current.id) run(() => selectBranchAction(slug, b.id));
                    }}
                    aria-current={b.id === current.id ? "true" : undefined}
                    className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-mint-50"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{b.name}</span>
                      <span className="block text-xs text-muted">
                        {b.code}
                        {b.isMain && " · Main branch"}
                      </span>
                    </span>
                    {b.id === current.id && <Check className="size-4 text-forest-900" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Popover>
      {result && !result.ok && <Notice result={result} className="absolute right-4 mt-2 max-w-xs" />}
    </div>
  );
}

export function WorkspaceNav({ slug, items }: { slug: string; items: { href: string; label: string }[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Workspace" className="-mb-px flex gap-1 overflow-x-auto">
      {items.map((item) => {
        const href = `/w/${slug}${item.href}`;
        const active = item.href === "" ? pathname === href : pathname.startsWith(href);
        return (
          <Link
            key={item.href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "border-b-2 px-3 py-3 text-sm font-semibold whitespace-nowrap transition-colors",
              active ? "border-forest-900 text-forest-900" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
