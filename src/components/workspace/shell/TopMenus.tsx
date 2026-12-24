"use client";

import { Bell, LogOut, Settings, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { LogoutButton } from "@/components/auth/LogoutButton";
import { InstallMenuItem } from "@/components/pwa/InstallApp";
import type { Notification } from "@/lib/dashboard/data";
import { ROLE_LABELS, type Role } from "@/lib/rbac/permissions";
import { Popover, RoleBadge } from "../ui";

const menuItem =
  "flex w-full items-center gap-3 rounded-xl px-2 py-2 text-sm font-medium text-ink transition-colors hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500";

/** What needs attention. Only real items; stock and billing alerts arrive with those modules. */
export function NotificationsMenu({ items }: { items: Notification[] }) {
  const count = items.length;
  return (
    <Popover
      align="end"
      label={count ? `Notifications: ${count} need attention` : "Notifications: nothing needs attention"}
      trigger={() => (
        <span className="relative inline-flex size-10 items-center justify-center rounded-full text-ink-soft transition-colors hover:bg-mint-100 hover:text-forest-900">
          <Bell className="size-5" aria-hidden="true" />
          {count > 0 && (
            <span className="absolute top-1.5 right-1.5 flex min-w-4 items-center justify-center rounded-full bg-forest-900 px-1 text-[10px] leading-4 font-bold text-white tabular-nums" aria-hidden="true">
              {count}
            </span>
          )}
        </span>
      )}
    >
      {(close) => (
        <div>
          <p className="px-2 pt-1 pb-2 text-sm font-bold text-ink">Notifications</p>
          {count === 0 ? (
            <div className="px-2 pb-2 text-sm">
              <p className="text-ink">Nothing needs your attention.</p>
              <p className="mt-1 text-muted">Low-stock and billing alerts will appear here once those modules are available.</p>
            </div>
          ) : (
            <ul className="space-y-0.5">
              {items.map((n) => (
                <li key={n.id}>
                  <Link href={n.href} onClick={close} className="block rounded-xl p-2 transition-colors hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
                    <span className="block text-sm font-semibold text-ink">{n.title}</span>
                    <span className="block text-xs text-muted">{n.detail}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Popover>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)![0] : "")).toUpperCase() || "?";
}

/** The signed-in person: role in this shop, account settings, switching and logout. */
export function ProfileMenu({
  name,
  email,
  role,
  slug,
  isSuperAdmin,
}: {
  name: string;
  email: string;
  role: Role;
  slug: string;
  isSuperAdmin: boolean;
}) {
  return (
    <Popover
      align="end"
      label={`Account menu for ${name}`}
      trigger={() => (
        <span className="flex items-center gap-2 rounded-full p-1 transition-colors hover:bg-mint-100 md:pe-3">
          <span className="flex size-8 items-center justify-center rounded-full bg-forest-900 text-xs font-bold text-white" aria-hidden="true">
            {initials(name)}
          </span>
          <span className="hidden min-w-0 text-left md:block">
            <span className="block max-w-36 truncate text-sm leading-tight font-semibold text-ink">{name}</span>
            <span className="block text-xs leading-tight text-muted">{ROLE_LABELS[role]}</span>
          </span>
        </span>
      )}
    >
      {(close) => (
        <div>
          <div className="border-b border-line px-2 pt-1 pb-3">
            <p className="truncate text-sm font-semibold text-ink">{name}</p>
            <p className="truncate text-xs text-muted">{email}</p>
            <div className="mt-2">
              <RoleBadge role={role} />
            </div>
          </div>
          <div className="mt-2 space-y-0.5">
            <Link href={`/w/${slug}/settings`} onClick={close} className={menuItem}>
              <Settings className="size-4 text-forest-800" aria-hidden="true" />
              Account and settings
            </Link>
            {isSuperAdmin && (
              <Link href="/admin" onClick={close} className={menuItem}>
                <ShieldCheck className="size-4 text-forest-800" aria-hidden="true" />
                Platform admin
              </Link>
            )}
            <InstallMenuItem className={menuItem} onDone={close} />
            <LogoutButton className={menuItem}>
              <LogOut className="size-4 text-forest-800" aria-hidden="true" />
              Log out
            </LogoutButton>
          </div>
        </div>
      )}
    </Popover>
  );
}
