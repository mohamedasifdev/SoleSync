import { Search } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { FilterForm } from "@/components/inventory/FilterForm";
import { PageSkeleton } from "@/components/inventory/layout";
import { Container } from "@/components/ui/Container";
import { inputClass, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";

/** Page frame: the content streams in behind a skeleton. */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8 print:max-w-none print:p-0">
        <Suspense fallback={<PageSkeleton rows={5} />}>{children}</Suspense>
      </Container>
    </main>
  );
}

export type FilterSelect = { name: string; label: string; value: string; options: readonly { value: string; label: string }[] };

/** Search and select filters kept in the URL. */
export function Filters({ action, q, placeholder, selects = [], texts = [], hidden }: { action: string; q?: string; placeholder: string; selects?: FilterSelect[]; /** Short extra text filters, such as a size. */ texts?: { name: string; label: string; value: string }[]; hidden?: Record<string, string> }) {
  return (
    <FilterForm action={action} className="mt-5 flex flex-wrap items-center gap-2 print:hidden">
      {Object.entries(hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="relative min-w-0 grow basis-64">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <input type="search" name="q" defaultValue={q} placeholder={placeholder} aria-label={placeholder} className={cn(inputClass, "h-10 ps-10")} />
      </div>
      {selects.map((s) => (
        <select key={s.name} name={s.name} defaultValue={s.value} aria-label={s.label} className={cn(inputClass, "h-10 w-auto! max-w-full grow pe-8 sm:grow-0")}>
          {s.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ))}
      {texts.map((t) => (
        <input key={t.name} name={t.name} defaultValue={t.value} aria-label={t.label} placeholder={t.label} maxLength={40} className={cn(inputClass, "h-10 w-28! grow sm:grow-0")} />
      ))}
      <button type="submit" className={cn(secondarySmall, "h-10")}>
        Search
      </button>
    </FilterForm>
  );
}

/** A URL with the current filters and another page number. */
export function pageHref(base: string, query: Record<string, string | undefined>) {
  return (page: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
    if (page > 1) params.set("page", String(page));
    const s = params.toString();
    return s ? `${base}?${s}` : base;
  };
}
