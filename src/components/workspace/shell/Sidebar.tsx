"use client";

import {
  Activity,
  Barcode,
  BarChart3,
  Boxes,
  Building2,
  CloudOff,
  ImageIcon,
  LayoutDashboard,
  Menu,
  Package,
  ReceiptText,
  RotateCcw,
  ScanLine,
  ScrollText,
  Settings,
  Sparkles,
  TrendingUp,
  Truck,
  Users,
  UsersRound,
  Wallet,
  Warehouse,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/ui/Logo";
import { cn } from "@/lib/cn";
import { MODULE_GROUPS, type ModuleKey, type NavItem } from "@/lib/dashboard/modules";

const ICONS: Record<ModuleKey, LucideIcon> = {
  dashboard: LayoutDashboard,
  products: Package,
  inventory: Boxes,
  barcodes: Barcode,
  purchases: Warehouse,
  suppliers: Truck,
  billing: ReceiptText,
  sales: ScrollText,
  returns: RotateCcw,
  offline: CloudOff,
  customers: UsersRound,
  expenses: Wallet,
  reports: BarChart3,
  intelligence: TrendingUp,
  visual: ImageIcon,
  assistant: Sparkles,
  branches: Building2,
  team: Users,
  activity: Activity,
  settings: Settings,
  solescan: ScanLine,
};

/** Grouped module links. Planned modules open a page that says they are not available yet. */
function NavList({ slug, items, onNavigate }: { slug: string; items: NavItem[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const base = `/w/${slug}`;
  return (
    <nav aria-label="Workspace" className="flex flex-col gap-6">
      {MODULE_GROUPS.map((group) => {
        const groupItems = items.filter((i) => i.group === group.key);
        if (groupItems.length === 0) return null;
        return (
          <div key={group.key}>
            <p id={`nav-${group.key}`} className="px-3 pb-1.5 text-xs font-medium text-white/45">
              {group.label}
            </p>
            <ul aria-labelledby={`nav-${group.key}`} className="flex flex-col gap-0.5">
              {groupItems.map((item) => {
                const href = `${base}${item.path}`;
                const active = item.path === "" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
                const Icon = ICONS[item.key];
                return (
                  <li key={item.key}>
                    <Link
                      href={href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm leading-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mint-400",
                        active
                          ? "bg-white font-semibold text-forest-950"
                          : item.live
                            ? "font-medium text-white/85 hover:bg-white/8 hover:text-white"
                            : "font-medium text-white/50 hover:bg-white/5 hover:text-white/75",
                      )}
                    >
                      <Icon className={cn("size-4 shrink-0", active ? "text-forest-700" : item.live ? "text-mint-300" : "text-white/40")} aria-hidden="true" />
                      <span className="min-w-0 flex-1">{item.label}</span>
                      {!item.live && (
                        <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", active ? "bg-mint-100 text-forest-800" : "bg-white/8 text-white/55")}>
                          Soon<span className="sr-only">: not available yet</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** Desktop: a fixed column. Hidden below lg, where MobileNav takes over. */
export function Sidebar({ slug, items }: { slug: string; items: NavItem[] }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col bg-forest-950 lg:flex print:hidden">
      <div className="flex h-16 items-center px-5">
        <Logo inverted eager className="focus-visible:outline-2 focus-visible:outline-mint-400" />
      </div>
      {/* relative: keeps the screen-reader text of the links inside this box. Without it, the text
          below the fold makes the whole page taller and the sidebar scrolls away. */}
      <div className="scroll-on-dark relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-2 pb-6">
        <NavList slug={slug} items={items} />
      </div>
    </aside>
  );
}

/** Below lg: a menu button that opens the same navigation in a modal drawer. */
export function MobileNav({ slug, items }: { slug: string; items: NavItem[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="-ms-2 inline-flex size-10 items-center justify-center rounded-xl text-ink transition-colors hover:bg-mint-100 focus-visible:outline-2 focus-visible:outline-mint-500 lg:hidden"
      >
        <Menu className="size-5" aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        aria-label="Workspace navigation"
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        className="m-0 h-dvh max-h-none w-[min(20rem,86vw)] max-w-none bg-forest-950 p-0 text-white backdrop:bg-forest-950/40 lg:hidden"
      >
        <div className="flex h-full flex-col">
          <div className="flex h-16 items-center justify-between ps-5 pe-3">
            <Logo inverted className="focus-visible:outline-2 focus-visible:outline-mint-400" />
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close navigation"
              className="inline-flex size-10 items-center justify-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-mint-400"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
          <div className="scroll-on-dark relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <NavList slug={slug} items={items} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      </dialog>
    </>
  );
}
