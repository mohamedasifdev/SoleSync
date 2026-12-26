"use client";

import { AlertCircle, Check, Plus, ScanBarcode, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { createBrandAction, createProductAction, updateProductAction, type InventoryResult } from "@/app/actions/inventory";
import { FieldShell, SelectInput, TextInput, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import {
  COLOUR_PRESETS,
  GENDERS,
  GST_RATES,
  SIZE_SYSTEMS,
  compareSizes,
  countFormat,
  formatPaise,
  normalizeKey,
  rupeesToPaise,
} from "@/lib/inventory/constants";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { BarcodeGrid } from "@/components/barcodes/BarcodeGrid";
import { ImageUploader, type FormImage } from "./ImageUploader";
import { Swatch } from "./kit";

export type ProductFormValues = {
  name: string;
  articleNumber: string;
  brandId: string;
  categoryId: string;
  subcategoryId: string;
  gender: string;
  description: string;
  material: string;
  purchasePrice: string;
  mrp: string;
  sellingPrice: string;
  gstRate: string;
  hsnCode: string;
  sizeSystem: string;
  sizes: string[];
  colours: { name: string; hex: string }[];
  lowStockThreshold: string;
  status: "active" | "inactive";
  images: { id: string; url: string }[];
};

type Options = {
  categories: { id: string; name: string; archived: boolean; subcategories: { id: string; name: string; archived: boolean }[] }[];
  brands: { id: string; name: string; archived: boolean }[];
};

/**
 * Add / edit product. Sizes and colours generate the variants (one SKU per
 * size and colour); opening stock can be entered for a new product right
 * here in a size × colour grid.
 */
export function ProductForm({
  slug,
  productId,
  initial,
  options,
  openingBranches,
  defaultBranchId,
  lockedVariants,
  barcodes: savedBarcodes,
}: {
  slug: string;
  productId?: string;
  initial: ProductFormValues;
  options: Options;
  /** Branches where opening stock may be entered (new products only). */
  openingBranches?: { id: string; name: string }[];
  defaultBranchId?: string | null;
  /** Edit: "size|colour" keys that have stock and cannot be removed. */
  lockedVariants?: Record<string, number>;
  /** Edit: manufacturer barcodes by "SIZE|COLOUR" key. */
  barcodes?: Record<string, string>;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [brands, setBrands] = useState(options.brands);
  const [images, setImages] = useState<FormImage[]>(() => initial.images.map((i) => ({ key: i.id, id: i.id, url: i.url, preview: null, progress: 100, error: null, fresh: false })));
  const [openingBranch, setOpeningBranch] = useState(defaultBranchId ?? openingBranches?.[0]?.id ?? "");
  const [opening, setOpening] = useState<Record<string, string>>({});
  const [codes, setCodes] = useState<Record<string, string>>(savedBarcodes ?? {});
  const [showCodes, setShowCodes] = useState(false);
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();
  const errors = result?.fieldErrors ?? {};
  const set = <K extends keyof ProductFormValues>(k: K, value: ProductFormValues[K]) => setV((p) => ({ ...p, [k]: value }));
  const bind = (k: "name" | "articleNumber" | "material" | "purchasePrice" | "mrp" | "sellingPrice" | "hsnCode" | "lowStockThreshold") => ({
    name: k,
    value: v[k],
    error: errors[k],
    onChange: (e: { target: { value: string } }) => set(k, e.target.value),
  });

  const category = options.categories.find((c) => c.id === v.categoryId);
  const system = SIZE_SYSTEMS.find((s) => s.value === v.sizeSystem) ?? SIZE_SYSTEMS[0];
  const variantCount = v.sizes.length * v.colours.length;
  const sortedSizes = useMemo(() => [...v.sizes].sort(compareSizes), [v.sizes]);
  const uploading = images.some((i) => !i.id && !i.error);

  const mrp = rupeesToPaise(v.mrp);
  const sell = rupeesToPaise(v.sellingPrice);
  const cost = rupeesToPaise(v.purchasePrice);
  const margin = sell !== null && cost !== null && sell > 0 ? { amount: sell - cost, pct: Math.round(((sell - cost) / sell) * 1000) / 10 } : null;

  function chooseSystem(value: string) {
    const locked = Object.keys(lockedVariants ?? {}).length > 0;
    setV((p) => ({
      ...p,
      sizeSystem: value,
      // A new system starts with no sizes picked; sizes that have stock are kept.
      sizes: value === "free" ? ["Free size"] : locked ? p.sizes.filter((x) => isLocked(lockedVariants, x, null)) : [],
    }));
  }

  function toggleSize(size: string) {
    const key = normalizeKey(size);
    if (v.sizes.some((s) => normalizeKey(s) === key)) set("sizes", v.sizes.filter((s) => normalizeKey(s) !== key));
    else set("sizes", [...v.sizes, size].sort(compareSizes));
  }

  function toggleColour(c: { name: string; hex: string }) {
    const key = normalizeKey(c.name);
    if (v.colours.some((x) => normalizeKey(x.name) === key)) set("colours", v.colours.filter((x) => normalizeKey(x.name) !== key));
    else set("colours", [...v.colours, c]);
  }

  function submit() {
    if (uploading) return setResult({ ok: false, message: "Wait for the images to finish uploading." });
    // Only barcodes that were typed or changed are sent, for sizes and colours still on the form.
    const barcodes = sortedSizes.flatMap((size) =>
      v.colours.flatMap((c) => {
        const code = (codes[codeKey(size, c.name)] ?? "").trim();
        return code === (savedBarcodes?.[codeKey(size, c.name)] ?? "") ? [] : [{ size, colour: c.name, code }];
      }),
    );
    const product = { ...v, sizes: sortedSizes, barcodes, images: images.filter((i) => i.id).map((i) => i.id!) };
    const cells = openingBranch
      ? Object.entries(opening)
          .filter(([, q]) => Number(q) > 0)
          .map(([k, q]) => {
            const [size, colour] = k.split("|");
            return { size, colour, quantity: Number(q) };
          })
      : [];
    start(async () => {
      try {
        const r = productId
          ? await updateProductAction(slug, productId, product)
          : await createProductAction(slug, { product, opening: cells.length ? { branchId: openingBranch, cells } : null });
        setResult(r);
        if (r.ok && r.productId) {
          router.push(`/w/${slug}/products/${r.productId}?saved=1`);
        } else {
          document.getElementById("product-form-errors")?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      } catch {
        setResult({ ok: false, message: "We couldn't reach the server. Check your connection and try again." });
      }
    });
  }

  const codeErrors = Object.keys(errors).some((k) => k.startsWith("barcode:"));
  const errorList = Object.entries(errors).filter(([, m]) => m);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="pb-28"
    >
      {result && !result.ok && (
        <div id="product-form-errors" role="alert" className="mb-5 rounded-2xl bg-critical-soft p-4 text-sm text-critical">
          <p className="flex items-center gap-2 font-semibold">
            <AlertCircle className="size-4" aria-hidden="true" />
            {result.message ?? "Check the highlighted fields."}
          </p>
          {errorList.length > 1 && (
            <ul className="mt-2 list-disc space-y-0.5 ps-9">
              {errorList.map(([k, m]) => (
                <li key={k}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 grid-cols-1 gap-5">
          <Section title="Product details">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextInput label="Product name" placeholder="Men's casual sandal" autoFocus={!productId} {...bind("name")} />
              <TextInput label="Article number" placeholder="B3-1001" hint="Your style or design number. Used to build the SKU of each size." autoCapitalize="characters" {...bind("articleNumber")} />
              <BrandField
                slug={slug}
                brands={brands}
                value={v.brandId}
                error={errors.brandId}
                onChange={(id) => set("brandId", id)}
                onCreated={(b) => {
                  setBrands((prev) => [...prev, { ...b, archived: false }].sort((x, y) => x.name.localeCompare(y.name)));
                  set("brandId", b.id);
                }}
              />
              <TextInput label="Material (optional)" placeholder="PU leather, EVA, canvas" {...bind("material")} />
              <SelectInput
                label="Category"
                name="categoryId"
                value={v.categoryId}
                error={errors.categoryId}
                onChange={(e) => setV((p) => ({ ...p, categoryId: e.target.value, subcategoryId: "" }))}
                options={[{ value: "", label: options.categories.length ? "No category" : "No categories yet" }, ...options.categories.filter((c) => !c.archived || c.id === v.categoryId).map((c) => ({ value: c.id, label: c.name }))]}
              />
              <SelectInput
                label="Subcategory (optional)"
                name="subcategoryId"
                value={v.subcategoryId}
                error={errors.subcategoryId}
                disabled={!category || category.subcategories.length === 0}
                onChange={(e) => set("subcategoryId", e.target.value)}
                options={[
                  { value: "", label: category?.subcategories.length ? "None" : "No subcategories" },
                  ...(category?.subcategories ?? []).filter((s) => !s.archived || s.id === v.subcategoryId).map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
            </div>
            <fieldset className="mt-4">
              <legend className="text-sm font-semibold text-ink">For</legend>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {GENDERS.map((g) => (
                  <Chip key={g.value} type="radio" name="gender" checked={v.gender === g.value} onChange={() => set("gender", g.value)}>
                    {g.label}
                  </Chip>
                ))}
              </div>
              {errors.gender && <p className="mt-1.5 text-sm font-medium text-critical">{errors.gender}</p>}
            </fieldset>
            <FieldShell label="Description (optional)" error={errors.description} className="mt-4">
              {(id, d) => (
                <textarea
                  id={id}
                  aria-describedby={d}
                  rows={3}
                  value={v.description}
                  onChange={(e) => set("description", e.target.value)}
                  maxLength={2000}
                  placeholder="Sole, closure, fit, care: what helps a customer choose."
                  className={cn(inputClass, "h-auto py-2.5")}
                />
              )}
            </FieldShell>
          </Section>

          <Section title="Price and tax" description="Prices in rupees, including GST. The selling price is what the counter charges; it cannot be above the MRP.">
            <div className="grid gap-4 sm:grid-cols-3">
              <TextInput label="Purchase price (₹)" inputMode="decimal" placeholder="450" {...bind("purchasePrice")} />
              <TextInput label="MRP (₹)" inputMode="decimal" placeholder="999" {...bind("mrp")} />
              <TextInput label="Selling price (₹)" inputMode="decimal" placeholder="899" {...bind("sellingPrice")} />
              <SelectInput
                label="GST rate"
                name="gstRate"
                value={v.gstRate}
                error={errors.gstRate}
                onChange={(e) => set("gstRate", e.target.value)}
                options={[{ value: "", label: "Choose" }, ...GST_RATES.map((r) => ({ value: String(r), label: `${r}%` }))]}
              />
              <TextInput label="HSN code (optional)" inputMode="numeric" placeholder="6402" maxLength={8} hint="Footwear is under chapter 64." {...bind("hsnCode")} />
              <div className="self-end rounded-xl bg-mint-50 px-3.5 py-2.5 text-sm ring-1 ring-line" aria-live="polite">
                <p className="text-xs text-muted">Margin per pair</p>
                <p className="font-semibold text-ink tabular-nums">{margin ? `${formatPaise(margin.amount)} (${margin.pct}%)` : "—"}</p>
                {mrp !== null && sell !== null && sell > mrp && <p className="text-xs font-medium text-critical">Above MRP</p>}
              </div>
            </div>
          </Section>

          <Section
            title="Sizes and colours"
            description={
              productId
                ? "Adding a size or colour creates new SKUs. A size or colour with stock cannot be removed; one that had stock before is kept as inactive history."
                : "Every size in every colour becomes its own item with its own SKU and stock."
            }
          >
            <fieldset>
              <legend className="text-sm font-semibold text-ink">Size system</legend>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {SIZE_SYSTEMS.map((s) => (
                  <Chip key={s.value} type="radio" name="sizeSystem" checked={v.sizeSystem === s.value} onChange={() => chooseSystem(s.value)}>
                    {s.label}
                  </Chip>
                ))}
              </div>
            </fieldset>

            {v.sizeSystem !== "free" && (
              <fieldset className="mt-4">
                <legend className="text-sm font-semibold text-ink">Sizes</legend>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[...new Set([...system.preset, ...sortedSizes])].sort(compareSizes).map((size) => {
                    const on = v.sizes.some((s) => normalizeKey(s) === normalizeKey(size));
                    const locked = isLocked(lockedVariants, size, null);
                    return (
                      <Chip key={size} type="checkbox" checked={on} disabled={on && locked} title={on && locked ? "Has stock" : undefined} onChange={() => toggleSize(size)} compact>
                        {size}
                      </Chip>
                    );
                  })}
                </div>
                <AddInline label="Add a size" placeholder={v.sizeSystem === "kids" ? "10C" : "7.5"} onAdd={(s) => !v.sizes.some((x) => normalizeKey(x) === normalizeKey(s)) && set("sizes", [...v.sizes, s.trim()].sort(compareSizes))} maxLength={12} />
                {errors.sizes && <p className="mt-1.5 text-sm font-medium text-critical">{errors.sizes}</p>}
              </fieldset>
            )}

            <fieldset className="mt-5">
              <legend className="text-sm font-semibold text-ink">Colours</legend>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {COLOUR_PRESETS.filter((p) => !v.colours.some((c) => normalizeKey(c.name) === normalizeKey(p.name))).map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => toggleColour(p)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-sm text-ink-soft ring-1 ring-line hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500"
                  >
                    <Swatch hex={p.hex} />
                    {p.name}
                  </button>
                ))}
              </div>
              <CustomColour onAdd={(c) => !v.colours.some((x) => normalizeKey(x.name) === normalizeKey(c.name)) && set("colours", [...v.colours, c])} />
              {v.colours.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2" aria-label="Selected colours">
                  {v.colours.map((c, i) => {
                    const locked = isLocked(lockedVariants, null, c.name);
                    return (
                      <li key={c.name} className="inline-flex h-9 items-center gap-2 rounded-full bg-forest-900 ps-1.5 pe-1 text-sm font-semibold text-white">
                        <label className="relative inline-flex size-6 cursor-pointer items-center justify-center rounded-full ring-2 ring-white/70" style={{ backgroundColor: c.hex || "#ffffff" }}>
                          <span className="sr-only">Swatch for {c.name}</span>
                          <input
                            type="color"
                            value={c.hex || "#ffffff"}
                            onChange={(e) => set("colours", v.colours.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))}
                            className="absolute inset-0 cursor-pointer opacity-0"
                          />
                        </label>
                        {c.name}
                        <button
                          type="button"
                          disabled={locked}
                          title={locked ? "Has stock" : undefined}
                          onClick={() => toggleColour(c)}
                          aria-label={`Remove ${c.name}`}
                          className="inline-flex size-7 items-center justify-center rounded-full hover:bg-white/15 disabled:opacity-40"
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {errors.colours && <p className="mt-1.5 text-sm font-medium text-critical">{errors.colours}</p>}
            </fieldset>
            <p className="mt-4 rounded-xl bg-mint-50 px-3.5 py-2.5 text-sm text-ink-soft ring-1 ring-line">
              {v.colours.length} {v.colours.length === 1 ? "colour" : "colours"} × {v.sizes.length} {v.sizes.length === 1 ? "size" : "sizes"} ={" "}
              <span className="font-semibold text-ink">
                {variantCount} {variantCount === 1 ? "item" : "items"}
              </span>
              , each with its own SKU and stock.
            </p>
          </Section>

          {variantCount > 0 && (
            <Section title="Manufacturer barcodes (optional)" description="SoleSync gives every size and colour its own shop barcode. If the box already has a barcode, link it here and scanning the box finds the right size.">
              {showCodes || codeErrors ? (
                <BarcodeGrid sizes={sortedSizes} colours={v.colours} cellId={codeKey} values={codes} onChange={setCodes} errors={Object.fromEntries(Object.entries(errors).flatMap(([k, m]) => (k.startsWith("barcode:") ? [[k.slice(8), m]] : [])))} />
              ) : (
                <button type="button" onClick={() => setShowCodes(true)} className={secondarySmall}>
                  <ScanBarcode className="size-4" aria-hidden="true" />
                  {Object.values(codes).some(Boolean) ? "Change box barcodes" : "Add box barcodes"}
                </button>
              )}
            </Section>
          )}

          {!productId && openingBranches && openingBranches.length > 0 && variantCount > 0 && (
            <Section title="Opening stock (optional)" description="Pairs you already have on the shelf. Recorded as opening stock in the stock history. You can also add stock later.">
              {openingBranches.length > 1 && (
                <SelectInput
                  label="Branch"
                  className="max-w-xs"
                  value={openingBranch}
                  onChange={(e) => setOpeningBranch(e.target.value)}
                  options={openingBranches.map((b) => ({ value: b.id, label: b.name }))}
                />
              )}
              <OpeningGrid sizes={sortedSizes} colours={v.colours} values={opening} onChange={setOpening} />
            </Section>
          )}
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-5">
          <Section title="Images">
            <ImageUploader slug={slug} images={images} onChange={setImages} error={errors.images} />
          </Section>
          <Section title="Status and alerts">
            <fieldset>
              <legend className="text-sm font-semibold text-ink">Status</legend>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <Chip type="radio" name="status" checked={v.status === "active"} onChange={() => set("status", "active")}>
                  Active
                </Chip>
                <Chip type="radio" name="status" checked={v.status === "inactive"} onChange={() => set("status", "inactive")}>
                  Inactive
                </Chip>
              </div>
              <p className="mt-1.5 text-xs text-muted">Inactive products stay in stock records but will not be offered at billing.</p>
            </fieldset>
            <TextInput label="Low-stock alert at" inputMode="numeric" className="mt-4" hint="Pairs per size at a branch. Change it per size and branch later." {...bind("lowStockThreshold")} />
          </Section>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur lg:ps-64">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-end gap-2 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8">
          <p className="me-auto hidden text-sm text-muted sm:block">
            {variantCount > 0 ? `${countFormat.format(variantCount)} ${variantCount === 1 ? "item" : "items"} will be saved.` : "Choose sizes and colours."}
          </p>
          <button type="button" onClick={() => router.back()} className={secondarySmall}>
            Cancel
          </button>
          <button type="submit" disabled={pending || uploading} className={cn(primarySmall, "min-w-32")}>
            {pending ? <LatticeLoader className="size-4" /> : <Check className="size-4" aria-hidden="true" />}
            {pending ? "Saving…" : productId ? "Save changes" : "Save product"}
          </button>
        </div>
      </div>
    </form>
  );
}

const codeKey = (size: string, colour: string) => `${normalizeKey(size)}|${normalizeKey(colour)}`;

function isLocked(locked: Record<string, number> | undefined, size: string | null, colour: string | null) {
  if (!locked) return false;
  return Object.keys(locked).some((k) => {
    const [s, c] = k.split("|");
    return (size === null || s === normalizeKey(size)) && (colour === null || c === normalizeKey(colour));
  });
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const id = `s-${title.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <section aria-labelledby={id} className="card min-w-0 p-5 sm:p-6">
      <h2 id={id} className="text-base font-bold text-ink">
        {title}
      </h2>
      {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Chip({
  type,
  name,
  checked,
  onChange,
  disabled,
  children,
  compact,
  title,
}: {
  type: "radio" | "checkbox";
  name?: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  children: ReactNode;
  compact?: boolean;
  title?: string;
}) {
  return (
    <label
      title={title}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1.5 rounded-full text-sm font-semibold ring-1 transition-colors select-none has-focus-visible:ring-2 has-focus-visible:ring-mint-500",
        compact ? "h-8 min-w-10 justify-center px-2.5" : "h-9 px-3.5",
        checked ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line hover:bg-mint-50",
        disabled && "cursor-not-allowed opacity-70",
      )}
    >
      <input type={type} name={name} checked={checked} onChange={onChange} disabled={disabled} className="sr-only" />
      {children}
    </label>
  );
}

function AddInline({ label, placeholder, onAdd, maxLength }: { label: string; placeholder: string; onAdd: (value: string) => void; maxLength: number }) {
  const [value, setValue] = useState("");
  const add = () => {
    if (value.trim()) onAdd(value.trim());
    setValue("");
  };
  return (
    <div className="mt-2 flex max-w-xs gap-2">
      <label className="sr-only" htmlFor="add-size">
        {label}
      </label>
      <input
        id="add-size"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        className={cn(inputClass, "h-9")}
      />
      <button type="button" onClick={add} className={cn(secondarySmall, "shrink-0")}>
        <Plus className="size-3.5" aria-hidden="true" />
        {label}
      </button>
    </div>
  );
}

function CustomColour({ onAdd }: { onAdd: (c: { name: string; hex: string }) => void }) {
  const [name, setName] = useState("");
  const [hex, setHex] = useState("#6b4226");
  const add = () => {
    if (!name.trim()) return;
    onAdd({ name: name.trim().replace(/\s+/g, " "), hex });
    setName("");
  };
  return (
    <div className="mt-2 flex max-w-sm flex-wrap gap-2">
      <label className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl ring-1 ring-line" style={{ backgroundColor: hex }}>
        <span className="sr-only">Swatch colour</span>
        <input type="color" value={hex} onChange={(e) => setHex(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
      </label>
      <label className="sr-only" htmlFor="custom-colour">
        Custom colour name
      </label>
      <input
        id="custom-colour"
        value={name}
        maxLength={30}
        placeholder="Other colour, e.g. Olive"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        className={cn(inputClass, "h-9 min-w-0 flex-1")}
      />
      <button type="button" onClick={add} className={cn(secondarySmall, "shrink-0")}>
        <Plus className="size-3.5" aria-hidden="true" />
        Add colour
      </button>
    </div>
  );
}

function BrandField({
  slug,
  brands,
  value,
  error,
  onChange,
  onCreated,
}: {
  slug: string;
  brands: Options["brands"];
  value: string;
  error?: string;
  onChange: (id: string) => void;
  onCreated: (b: { id: string; name: string }) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (adding) {
    return (
      <FieldShell label="New brand" error={message ?? undefined}>
        {(id, d) => (
          <div className="flex gap-2">
            <input
              id={id}
              aria-describedby={d}
              autoFocus
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
                if (e.key === "Escape") setAdding(false);
              }}
              className={inputClass}
            />
            <button
              type="button"
              disabled={pending || !name.trim()}
              className={cn(primarySmall, "h-11 shrink-0")}
              onClick={() =>
                start(async () => {
                  const r = await createBrandAction(slug, { name: name.trim() });
                  if (!r.ok || !r.id) return setMessage(r.fieldErrors?.name ?? r.message ?? "Could not add the brand.");
                  onCreated({ id: r.id, name: name.trim() });
                  setAdding(false);
                  setName("");
                  setMessage(null);
                })
              }
            >
              Add
            </button>
            <button type="button" onClick={() => setAdding(false)} className={cn(secondarySmall, "h-11 shrink-0")}>
              Cancel
            </button>
          </div>
        )}
      </FieldShell>
    );
  }
  return (
    <div>
      <SelectInput
        label="Brand"
        name="brandId"
        value={value}
        error={error}
        onChange={(e) => (e.target.value === "__new" ? setAdding(true) : onChange(e.target.value))}
        options={[{ value: "", label: "No brand" }, ...brands.filter((b) => !b.archived || b.id === value).map((b) => ({ value: b.id, label: b.name })), { value: "__new", label: "+ Add a new brand…" }]}
      />
    </div>
  );
}

function OpeningGrid({ sizes, colours, values, onChange }: { sizes: string[]; colours: { name: string; hex: string }[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const total = Object.entries(values)
    .filter(([k]) => sizes.includes(k.split("|")[0]) && colours.some((c) => c.name === k.split("|")[1]))
    .reduce((s, [, q]) => s + (Number(q) > 0 ? Number(q) : 0), 0);
  return (
    <div className="mt-4">
      <div className="relative -mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
        <table className="text-sm">
          <caption className="sr-only">Opening stock by colour and size</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-white py-2 pe-3 text-left text-xs font-medium text-muted">
                Colour / size
              </th>
              {sizes.map((s) => (
                <th key={s} scope="col" className="min-w-14 px-1 py-2 text-center text-xs font-semibold text-ink">
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {colours.map((c) => (
              <tr key={c.name}>
                <th scope="row" className="sticky left-0 z-10 bg-white py-1 pe-3 text-left font-semibold whitespace-nowrap text-ink">
                  <span className="inline-flex items-center gap-2">
                    <Swatch hex={c.hex} />
                    {c.name}
                  </span>
                </th>
                {sizes.map((s) => {
                  const k = `${s}|${c.name}`;
                  return (
                    <td key={s} className="px-1 py-1">
                      <input
                        inputMode="numeric"
                        aria-label={`${c.name}, size ${s}`}
                        value={values[k] ?? ""}
                        placeholder="0"
                        onChange={(e) => onChange({ ...values, [k]: e.target.value.replace(/\D/g, "").slice(0, 5) })}
                        className="h-10 w-14 rounded-lg bg-white text-center text-sm font-semibold text-ink tabular-nums ring-1 ring-line placeholder:text-muted/50 focus:ring-2 focus:ring-mint-500 focus:outline-none"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-sm text-ink-soft">
        Total: <span className="font-semibold text-ink tabular-nums">{countFormat.format(total)}</span> pairs
      </p>
    </div>
  );
}
