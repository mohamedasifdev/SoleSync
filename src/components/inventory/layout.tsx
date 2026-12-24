import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Server-rendered pieces shared by the product and inventory pages. */

export function PageHeader({ title, description, actions, back }: { title: string; description?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="mb-2 inline-flex items-center gap-1 rounded-md text-sm font-medium text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500">
            <ChevronLeft className="size-4" aria-hidden="true" />
            {back.label}
          </Link>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-balance text-ink sm:text-3xl">{title}</h1>
        {description && <div className="mt-1.5 max-w-2xl text-sm text-muted sm:text-base">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Section tabs (Products / Categories & brands / Import). Plain links: each tab is its own page. */
export function SubNav({ items, current, label }: { items: { key: string; label: string; href: string }[]; current: string; label: string }) {
  return (
    <nav aria-label={label} className="relative -mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex w-max gap-1 rounded-full bg-white/70 p-1 ring-1 ring-line">
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={i.href}
              aria-current={i.key === current ? "page" : undefined}
              className={cn(
                "inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-mint-500",
                i.key === current ? "bg-forest-900 text-white" : "text-ink-soft hover:bg-mint-50 hover:text-ink",
              )}
            >
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function productTabs(slug: string, opts: { catalog: boolean; importing: boolean }) {
  return [
    { key: "products", label: "Products", href: `/w/${slug}/products` },
    ...(opts.catalog ? [{ key: "catalog", label: "Categories & brands", href: `/w/${slug}/products/categories` }] : []),
    ...(opts.importing ? [{ key: "import", label: "Import", href: `/w/${slug}/products/import` }] : []),
  ];
}

export function inventoryTabs(slug: string, opts: { transfers: boolean }) {
  return [
    { key: "overview", label: "Overview", href: `/w/${slug}/inventory` },
    { key: "movements", label: "Stock history", href: `/w/${slug}/inventory/movements` },
    ...(opts.transfers ? [{ key: "transfers", label: "Transfers", href: `/w/${slug}/inventory/transfers` }] : []),
  ];
}

/** Previous / next with the page number; keeps every other query parameter. */
export function Pagination({ page, pages, total, noun, hrefFor }: { page: number; pages: number; total: number; noun: [string, string]; hrefFor: (page: number) => string }) {
  if (total === 0) return null;
  const btn = "inline-flex h-9 items-center gap-1 rounded-full px-3 text-sm font-semibold ring-1 ring-line transition-colors focus-visible:outline-2 focus-visible:outline-mint-500";
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-muted">
        {total.toLocaleString("en-IN")} {total === 1 ? noun[0] : noun[1]}
        {pages > 1 && (
          <>
            {" "}
            , page {page} of {pages}
          </>
        )}
      </p>
      {pages > 1 && (
        <div className="flex gap-2">
          {page > 1 ? (
            <Link href={hrefFor(page - 1)} className={cn(btn, "bg-white text-forest-900 hover:bg-mint-50")} rel="prev">
              <ChevronLeft className="size-4" aria-hidden="true" />
              Previous
            </Link>
          ) : (
            <span className={cn(btn, "text-muted/60")} aria-disabled="true">
              <ChevronLeft className="size-4" aria-hidden="true" />
              Previous
            </span>
          )}
          {page < pages ? (
            <Link href={hrefFor(page + 1)} className={cn(btn, "bg-white text-forest-900 hover:bg-mint-50")} rel="next">
              Next
              <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          ) : (
            <span className={cn(btn, "text-muted/60")} aria-disabled="true">
              Next
              <ChevronRight className="size-4" aria-hidden="true" />
            </span>
          )}
        </div>
      )}
    </nav>
  );
}

export function PageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="h-8 w-48 animate-pulse rounded-lg bg-white/70" />
      <div className="mt-3 h-4 w-80 max-w-full animate-pulse rounded bg-white/60" />
      <div className="mt-6 h-11 w-full max-w-xl animate-pulse rounded-full bg-white/70" />
      <div className="card mt-6 p-5">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-line/60 py-3 last:border-0">
            <div className="size-12 animate-pulse rounded-xl bg-mint-50" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-1/3 animate-pulse rounded bg-mint-100" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-mint-50" />
            </div>
            <div className="hidden h-3.5 w-16 animate-pulse rounded bg-mint-50 sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Empty or not-found states: say what is going on and what to do next. */
export function Empty({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-mint-100 text-forest-800">{icon}</span>
      <p className="mt-4 font-bold text-ink">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
