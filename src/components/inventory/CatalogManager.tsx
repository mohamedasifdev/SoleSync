"use client";

import { Archive, ArchiveRestore, Check, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useState, useTransition } from "react";
import {
  addDefaultCategoriesAction,
  createBrandAction,
  createCategoryAction,
  deleteBrandAction,
  deleteCategoryAction,
  renameBrandAction,
  renameCategoryAction,
  setBrandStatusAction,
  setCategoryStatusAction,
  type InventoryResult,
} from "@/app/actions/inventory";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import type { BrandRow, CategoryRow } from "@/lib/inventory/catalog";
import { DEFAULT_CATEGORIES } from "@/lib/inventory/constants";

type Row = { id: string; name: string; status: "active" | "archived"; productCount: number };

/** Categories (with one level of subcategories) and brands of this shop. */
export function CatalogManager({ slug, categories, brands }: { slug: string; categories: CategoryRow[]; brands: BrandRow[] }) {
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<InventoryResult>, done?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        setResult(r);
        if (r.ok) done?.();
      } catch {
        setResult({ ok: false, message: "We couldn't reach the server. Try again." });
      }
    });
  const missingDefaults = DEFAULT_CATEGORIES.filter((d) => !categories.some((c) => c.name.toLowerCase() === d.toLowerCase())).length;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section aria-labelledby="cat-title" className="card min-w-0 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="cat-title" className="text-base font-bold text-ink">
              Categories
            </h2>
            <p className="mt-0.5 text-sm text-muted">Group your styles the way customers ask for them. Subcategories are optional.</p>
          </div>
          {missingDefaults > 0 && (
            <button type="button" className={secondarySmall} disabled={pending} onClick={() => run(() => addDefaultCategoriesAction(slug))}>
              <Sparkles className="size-4" aria-hidden="true" />
              Add standard footwear categories
            </button>
          )}
        </div>
        {missingDefaults > 0 && categories.length === 0 && (
          <p className="mt-3 rounded-xl bg-mint-50 px-3.5 py-2.5 text-sm text-ink-soft ring-1 ring-line">
            The standard set is {DEFAULT_CATEGORIES.join(", ")}. You can rename, archive or add to them afterwards.
          </p>
        )}
        <AddRow label="New category" placeholder="Party wear" pending={pending} onAdd={(name, done) => run(() => createCategoryAction(slug, { name }), done)} />
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {categories.length === 0 && <li className="py-6 text-center text-sm text-muted">No categories yet.</li>}
          {categories.map((c) => (
            <li key={c.id} className="py-3">
              <ItemRow
                row={c}
                pending={pending}
                onRename={(name, done) => run(() => renameCategoryAction(slug, c.id, { name }), done)}
                onArchive={(archived) => run(() => setCategoryStatusAction(slug, c.id, archived))}
                onDelete={() => confirm(`Delete ${c.name}?`) && run(() => deleteCategoryAction(slug, c.id))}
                deletable={c.productCount === 0 && c.subcategories.length === 0}
              />
              <div className="ms-4 mt-2 border-s-2 border-mint-100 ps-4">
                <ul className="divide-y divide-line/60">
                  {c.subcategories.map((s) => (
                    <li key={s.id} className="py-2">
                      <ItemRow
                        row={s}
                        small
                        pending={pending}
                        onRename={(name, done) => run(() => renameCategoryAction(slug, s.id, { name }), done)}
                        onArchive={(archived) => run(() => setCategoryStatusAction(slug, s.id, archived))}
                        onDelete={() => confirm(`Delete ${s.name}?`) && run(() => deleteCategoryAction(slug, s.id))}
                        deletable={s.productCount === 0}
                      />
                    </li>
                  ))}
                </ul>
                {c.status === "active" && <AddRow small label={`Subcategory of ${c.name}`} placeholder="Add a subcategory" pending={pending} onAdd={(name, done) => run(() => createCategoryAction(slug, { name, parentId: c.id }), done)} />}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="brand-title" className="card min-w-0 content-start p-5 sm:p-6">
        <h2 id="brand-title" className="text-base font-bold text-ink">
          Brands
        </h2>
        <p className="mt-0.5 text-sm text-muted">Your own label and the brands you stock.</p>
        <AddRow label="New brand" placeholder="Brand name" pending={pending} onAdd={(name, done) => run(() => createBrandAction(slug, { name }), done)} />
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {brands.length === 0 && <li className="py-6 text-center text-sm text-muted">No brands yet.</li>}
          {brands.map((b) => (
            <li key={b.id} className="py-3">
              <ItemRow
                row={b}
                pending={pending}
                onRename={(name, done) => run(() => renameBrandAction(slug, b.id, { name }), done)}
                onArchive={(archived) => run(() => setBrandStatusAction(slug, b.id, archived))}
                onDelete={() => confirm(`Delete ${b.name}?`) && run(() => deleteBrandAction(slug, b.id))}
                deletable={b.productCount === 0}
              />
            </li>
          ))}
        </ul>
      </section>

      <div className="lg:col-span-2" aria-live="polite">
        <Notice result={result} />
      </div>
    </div>
  );
}

function AddRow({ label, placeholder, onAdd, pending, small }: { label: string; placeholder: string; onAdd: (name: string, done: () => void) => void; pending: boolean; small?: boolean }) {
  const [name, setName] = useState("");
  const id = `add-${label.replace(/\W+/g, "-")}`;
  return (
    <form
      className={cn("flex gap-2", small ? "mt-2 max-w-sm" : "mt-4")}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onAdd(name.trim(), () => setName(""));
      }}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input id={id} value={name} maxLength={60} placeholder={placeholder} onChange={(e) => setName(e.target.value)} className={cn(inputClass, small && "h-9")} />
      <button type="submit" disabled={pending || !name.trim()} className={cn(small ? secondarySmall : primarySmall, "shrink-0", !small && "h-11")}>
        <Plus className="size-4" aria-hidden="true" />
        Add
      </button>
    </form>
  );
}

function ItemRow({
  row,
  pending,
  onRename,
  onArchive,
  onDelete,
  deletable,
  small,
}: {
  row: Row;
  pending: boolean;
  onRename: (name: string, done: () => void) => void;
  onArchive: (archived: boolean) => void;
  onDelete: () => void;
  deletable: boolean;
  small?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(row.name);
  const iconBtn = "inline-flex size-8 items-center justify-center rounded-full text-ink-soft hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500 disabled:opacity-40";
  if (editing) {
    return (
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onRename(name.trim(), () => setEditing(false));
        }}
      >
        <label className="sr-only" htmlFor={`r-${row.id}`}>
          New name for {row.name}
        </label>
        <input id={`r-${row.id}`} autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={cn(inputClass, "h-9")} />
        <button type="submit" disabled={pending || !name.trim()} className={iconBtn} aria-label="Save name">
          <Check className="size-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => (setEditing(false), setName(row.name))} className={iconBtn} aria-label="Cancel">
          <X className="size-4" aria-hidden="true" />
        </button>
      </form>
    );
  }
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className={cn("truncate font-semibold", small ? "text-sm" : "", row.status === "archived" ? "text-muted line-through decoration-muted/50" : "text-ink")}>{row.name}</p>
        <p className="text-xs text-muted">
          {row.productCount} {row.productCount === 1 ? "product" : "products"}
          {row.status === "archived" && ", archived"}
        </p>
      </div>
      <div className="flex shrink-0">
        <button type="button" className={iconBtn} onClick={() => setEditing(true)} aria-label={`Rename ${row.name}`} title="Rename">
          <Pencil className="size-4" aria-hidden="true" />
        </button>
        {row.status === "active" ? (
          <button type="button" className={iconBtn} disabled={pending} onClick={() => onArchive(true)} aria-label={`Archive ${row.name}`} title="Archive">
            <Archive className="size-4" aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className={iconBtn} disabled={pending} onClick={() => onArchive(false)} aria-label={`Restore ${row.name}`} title="Restore">
            <ArchiveRestore className="size-4" aria-hidden="true" />
          </button>
        )}
        {deletable && (
          <button type="button" className={cn(iconBtn, "text-critical hover:bg-critical-soft")} disabled={pending} onClick={onDelete} aria-label={`Delete ${row.name}`} title="Delete">
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
