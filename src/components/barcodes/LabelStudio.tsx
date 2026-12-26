"use client";

import { AlertTriangle, ChevronLeft, ChevronRight, FileDown, Printer, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createLabelJobAction, deleteTemplateAction, labelItemsAction, saveTemplateAction, type BarcodeResult } from "@/app/actions/barcodes";
import { Dialog, Swatch, newRequestKey } from "@/components/inventory/kit";
import { printFrame, saveFile, usesOwnTab } from "@/components/receipts/print";
import { ScanBar } from "@/components/scanner/ScanBar";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, SelectInput, TextInput, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { compareSizes, countFormat } from "@/lib/inventory/constants";
import { LABEL_LIMITS, labelDesignSchema, labelSheetSchema, pagesFor, sheetProblem, type LabelDesign, type LabelSheet, type Template } from "@/lib/labels/design";
import { labelSvg, sheetSvg } from "@/lib/labels/html";
import type { LabelItem, LabelItems } from "@/lib/labels/jobs";
import { layoutLabel } from "@/lib/labels/layout";
import { DesignPanel, NumberField } from "./DesignPanel";
import { readSelection } from "./selection";

type Copies = Record<string, string>;
const digits = (s: string) => s.replace(/\D/g, "").slice(0, 4);
const plural = (n: number, one: string, many: string) => `${countFormat.format(n)} ${n === 1 ? one : many}`;

/**
 * Choose how many labels of each size, how they look and what they are
 * printed on, with the real label shown all the time. The server reads names
 * and prices again when the job is made.
 */
export function LabelStudio({ slug, branchId, initial, startCopies, start, templates, logoUrl, canSave }: { slug: string; branchId: string | null; initial: LabelItems | null; startCopies?: Record<string, number>; start?: { design: LabelDesign; sheet: LabelSheet }; templates: Template[]; logoUrl: string | null; canSave: boolean }) {
  const first = templates.find((t) => t.isDefault) ?? templates[0];
  const [items, setItems] = useState<LabelItem[]>(initial?.items ?? []);
  const [loading, setLoading] = useState(!initial);
  const [copies, setCopies] = useState<Copies>(() => (startCopies ? Object.fromEntries(Object.entries(startCopies).map(([k, v]) => [k, String(v)])) : Object.fromEntries((initial?.items ?? []).map((i) => [i.variantId, String(i.copies ?? 1)]))));
  const [templateId, setTemplateId] = useState(start ? "" : first.id);
  const [design, setDesign] = useState(start?.design ?? first.design);
  const [sheet, setSheet] = useState(start?.sheet ?? first.sheet);
  const [from, setFrom] = useState(1);
  const [filter, setFilter] = useState({ size: "", colour: "" });
  const [shownId, setShownId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const [busy, setBusy] = useState<"print" | "pdf" | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const job = useRef<{ for: string; id: string; key: string } | null>(null);

  // Items chosen on the list page live in this tab only, so they are read here and not on the server.
  useEffect(() => {
    if (initial) return;
    let live = true;
    const ids = readSelection(slug);
    const answer = ids.length ? labelItemsAction(slug, { source: { kind: "selection", ids }, branchId }) : Promise.resolve<BarcodeResult>({ ok: true });
    answer.then(
      (r) => {
        if (!live) return;
        const list = r.labels?.items ?? [];
        setItems(list);
        setCopies(Object.fromEntries(list.map((i) => [i.variantId, "1"])));
        if (!r.ok) setResult(r);
        setLoading(false);
      },
      () => {
        if (!live) return;
        setResult({ ok: false, message: "The chosen items could not be loaded. Check your connection and refresh." });
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [initial, slug, branchId]);

  const lines = useMemo(() => items.flatMap((i) => (Number(copies[i.variantId]) > 0 ? [{ variantId: i.variantId, copies: Number(copies[i.variantId]), data: i.data }] : [])), [items, copies]);
  const total = lines.reduce((s, l) => s + l.copies, 0);
  const cells = sheet.columns * sheet.rows;

  const checked = labelDesignSchema.safeParse(design);
  const checkedSheet = labelSheetSchema.safeParse(sheet);
  const errors: Record<string, string> = {};
  for (const i of checked.error?.issues ?? []) errors[`design.${i.path.join(".")}`] ??= i.message;
  for (const i of checkedSheet.error?.issues ?? []) errors[`sheet.${i.path.join(".")}`] ??= i.message;
  const valid = checked.success && checkedSheet.success;
  const misfit = valid ? sheetProblem(design, sheet) : "Correct the marked numbers.";
  const shown = items.find((i) => i.variantId === shownId) ?? items.find((i) => Number(copies[i.variantId]) > 0) ?? items[0];
  const picture = shown && valid ? layoutLabel(design, sheet, shown.data, Boolean(logoUrl && design.show.logo)) : null;
  // One label that cannot be scanned stops the whole job.
  const blocked = useMemo(() => {
    if (!valid || misfit) return null;
    for (const l of lines) {
      const { problem } = layoutLabel(design, sheet, l.data, Boolean(logoUrl && design.show.logo));
      if (problem) return `${l.data.articleNumber}, ${l.data.colour}, size ${l.data.size}: ${problem}`;
    }
    return null;
  }, [valid, misfit, lines, design, sheet, logoUrl]);
  const startAt = sheet.paper === "a4" ? Math.min(Math.max(1, Math.round(from)), cells) : 1;
  const pages = valid ? pagesFor(total, sheet, startAt) : 0;
  const tooMany = total > LABEL_LIMITS.labels ? `One job can have up to ${countFormat.format(LABEL_LIMITS.labels)} labels. Print the rest in a second job.` : null;
  const problem = misfit ?? tooMany ?? blocked;
  const at = Math.min(page, Math.max(0, pages - 1));

  const paper = useDeferredValue(useMemo(() => ({ lines, design, sheet, start: startAt }), [lines, design, sheet, startAt]));
  const sheetPicture = useMemo(() => (sheet.paper === "a4" && !misfit ? sheetSvg({ ...paper, sheet: paper.sheet, logoUrl: paper.design.show.logo ? logoUrl : null }, at, `Page ${at + 1}`) : null), [paper, at, logoUrl, misfit, sheet.paper]);

  const choose = (id: string) => {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setTemplateId(id);
    setDesign(t.design);
    setSheet(t.sheet);
    setPage(0);
  };
  const template = templates.find((t) => t.id === templateId);
  const changed = !template || JSON.stringify([template.design, template.sheet]) !== JSON.stringify([design, sheet]);

  const sizes = [...new Set(items.map((i) => i.size))].sort(compareSizes);
  const colours = [...new Set(items.map((i) => i.colour))].sort();
  const visible = items.filter((i) => (!filter.size || i.size === filter.size) && (!filter.colour || i.colour === filter.colour));
  const setVisible = (of: (i: LabelItem) => number) => setCopies((c) => ({ ...c, ...Object.fromEntries(visible.map((i) => [i.variantId, String(of(i))])) }));
  const products = [...new Map(visible.map((i) => [i.productId, i])).values()];
  const received = items.some((i) => i.copies !== null) && initial?.source.kind === "receipt";

  async function makeJob(): Promise<string> {
    const body = { branchId: initial?.branch?.id ?? branchId, source: { kind: initial?.source.kind ?? "selection", id: initial?.source.kind === "stock" ? "" : (initial?.source.id ?? "") }, templateName: changed ? "" : (template?.name ?? ""), design, sheet, start: startAt, lines: lines.map((l) => ({ variantId: l.variantId, copies: l.copies })) };
    const signature = JSON.stringify(body);
    // Printing and saving the same labels is one job in the history; a retry keeps its key, so it is saved once.
    if (job.current?.for !== signature) job.current = { for: signature, id: "", key: newRequestKey() };
    const mine = job.current;
    if (!mine.id) {
      const r = await createLabelJobAction(slug, { ...body, requestKey: mine.key });
      if (!r.ok || !r.id) throw new Error(r.message ?? "The labels could not be made. Try again.");
      mine.id = r.id;
    }
    return mine.id;
  }
  async function go(what: "print" | "pdf") {
    setBusy(what);
    setResult(null);
    // A phone opens the labels in a tab of their own, which must be opened within the tap.
    const tab = what === "print" && usesOwnTab() ? window.open("", "_blank") : null;
    try {
      const id = await makeJob();
      const url = `/api/w/${slug}/labels/${id}`;
      if (what === "pdf") {
        const res = await fetch(`${url}/pdf`, { cache: "no-store" });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "The PDF could not be made. Try again.");
        saveFile(new File([await res.blob()], /filename="([\w.-]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "labels.pdf", { type: "application/pdf" }));
        setResult({ ok: true, message: "PDF saved." });
      } else if (tab) tab.location.replace(`${url}/print?view=page&auto=1`);
      else if (usesOwnTab()) throw new Error("The browser blocked the print page. Allow pop-ups for SoleSync, then try again.");
      else await printFrame(`${url}/print`, "Labels to print", host.current!);
    } catch (e) {
      tab?.close();
      setResult({ ok: false, message: e instanceof TypeError ? "We couldn't reach the server. Check your connection and try again." : (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-6 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="grid min-w-0 grid-cols-1 gap-5">
        {branchId && (
          <ScanBar
            slug={slug}
            branchId={branchId}
            workflow="labels"
            enabled={!saving && !busy}
            hint="Scan an item to add one label."
            onItem={async (i) => {
              if (!items.some((x) => x.variantId === i.variantId)) {
                if (items.length >= LABEL_LIMITS.items) return { tone: "bad", text: `Up to ${LABEL_LIMITS.items} different items fit in one job.` };
                const r = await labelItemsAction(slug, { source: { kind: "selection", ids: [i.variantId] }, branchId });
                const added = r.labels?.items[0];
                if (!added) return { tone: "bad", text: r.message ?? "This item could not be added." };
                setItems((list) => (list.some((x) => x.variantId === added.variantId) ? list : [...list, added]));
              }
              setCopies((c) => ({ ...c, [i.variantId]: String(Math.min(9999, (Number(c[i.variantId]) || 0) + 1)) }));
              setShownId(i.variantId);
              return { tone: "good", text: "One label added." };
            }}
          />
        )}

        <section aria-labelledby="which-title" className="card min-w-0 p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="which-title" className="text-base font-bold text-ink">
              Labels to print
            </h2>
            <p className="text-sm text-muted">{initial?.source.label || "Chosen items"}</p>
          </div>
          {loading ? (
            <div className="flex h-40 items-center justify-center" role="status" aria-label="Loading the chosen items">
              <LatticeLoader className="size-9 text-mint-600" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted">
              <p className="font-semibold text-ink">No items yet</p>
              <p className="mt-1">Scan items here, or choose them from the list.</p>
              <Link href={`/w/${slug}/barcodes/items`} className={cn(primarySmall, "mt-4")}>
                Choose items
              </Link>
            </div>
          ) : (
            <>
              {initial?.more && <p className="mt-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-ink">Only the first {LABEL_LIMITS.items} items are shown. Print the others from the item list.</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                {(
                  [
                    ["size", "Every size", sizes],
                    ["colour", "Every colour", colours],
                  ] as const
                ).map(([k, all, list]) => (
                  <select key={k} aria-label={k === "size" ? "Show only size" : "Show only colour"} value={filter[k]} onChange={(e) => setFilter({ ...filter, [k]: e.target.value })} className={cn(inputClass, "h-10 w-auto! max-w-40")}>
                    <option value="">{all}</option>
                    {list.map((x) => (
                      <option key={x} value={x}>
                        {k === "size" ? `Size ${x}` : x}
                      </option>
                    ))}
                  </select>
                ))}
                <span className="ms-auto text-muted">Set {visible.length < items.length ? "these" : "all"} to</span>
                <button type="button" className={secondarySmall} onClick={() => setVisible(() => 1)}>
                  1 each
                </button>
                {received && (
                  <button type="button" className={secondarySmall} onClick={() => setVisible((i) => i.copies ?? 0)}>
                    Pairs received
                  </button>
                )}
                {branchId && (
                  <button type="button" className={secondarySmall} onClick={() => setVisible((i) => i.stock)}>
                    Pairs in stock
                  </button>
                )}
                <button type="button" className={secondarySmall} onClick={() => setVisible(() => 0)}>
                  None
                </button>
              </div>
              <div className="mt-4 grid gap-5">
                {products.map((p) => {
                  const own = visible.filter((i) => i.productId === p.productId);
                  return (
                    <section key={p.productId} aria-label={p.data.productName} className="border-t border-line pt-3 first:border-0 first:pt-0">
                      <h3 className="text-sm font-semibold text-ink">
                        {p.data.articleNumber} <span className="font-normal text-ink-soft">{p.data.productName}</span>
                      </h3>
                      {[...new Set(own.map((i) => i.colour))].map((colour) => (
                        <div key={colour} className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[7rem_minmax(0,1fr)]">
                          <p className="flex items-center gap-1.5 text-sm text-ink-soft sm:pt-6">
                            <Swatch hex={own.find((i) => i.colour === colour)!.colourHex} />
                            {colour}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {own
                              .filter((i) => i.colour === colour)
                              .map((i) => (
                                <label key={i.variantId} className="text-center text-xs font-semibold text-ink">
                                  {i.size}
                                  <input
                                    inputMode="numeric"
                                    aria-label={`Labels, ${p.data.articleNumber}, ${colour}, size ${i.size}, ${i.stock} in stock`}
                                    value={copies[i.variantId] ?? ""}
                                    placeholder="0"
                                    onFocus={() => setShownId(i.variantId)}
                                    onChange={(e) => setCopies({ ...copies, [i.variantId]: digits(e.target.value) })}
                                    className={cn("mt-1 block h-10 w-14 rounded-lg text-center text-sm font-semibold tabular-nums ring-1 placeholder:text-muted/50 focus:ring-2 focus:ring-mint-500 focus:outline-none", Number(copies[i.variantId]) > 0 ? "bg-mint-50 text-ink ring-mint-200" : "bg-white text-ink ring-line")}
                                  />
                                </label>
                              ))}
                          </div>
                        </div>
                      ))}
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {sheetPicture && total > 0 && (
          <section aria-labelledby="sheet-title" className="card min-w-0 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="sheet-title" className="text-base font-bold text-ink">
                Page {at + 1} of {pages}
              </h2>
              {pages > 1 && (
                <div className="flex gap-1">
                  <button type="button" aria-label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)} className={cn(secondarySmall, "px-2.5")}>
                    <ChevronLeft className="size-4" aria-hidden="true" />
                  </button>
                  <button type="button" aria-label="Next page" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} className={cn(secondarySmall, "px-2.5")}>
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            <div className="mx-auto mt-4 max-w-md bg-white text-black shadow-[0_1px_8px_rgb(7_35_25/0.18)] [&_svg]:block [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: sheetPicture }} />
          </section>
        )}
      </div>

      <aside className="card min-w-0 lg:sticky lg:top-24 lg:flex lg:max-h-[calc(100dvh-7.5rem)] lg:flex-col" aria-label="Label design">
        <div className="border-b border-line bg-mint-50/60 p-5">
          {picture ? (
            <div className="mx-auto bg-white text-black shadow-[0_1px_6px_rgb(7_35_25/0.2)] [&_svg]:block [&_svg]:w-full" style={{ width: `min(100%, ${Math.max(9, Math.min(20, design.width / 2.9))}rem)` }} dangerouslySetInnerHTML={{ __html: labelSvg(picture, design.show.logo ? logoUrl : null, "Label preview") }} />
          ) : (
            <p className="py-8 text-center text-sm text-muted">{valid ? "Choose an item to see its label." : "Correct the marked numbers to see the label."}</p>
          )}
          {picture && (picture.notes.length > 0 || picture.problem) && (
            <p className="mt-3 flex items-start gap-2 text-sm text-ink">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              {picture.problem ?? picture.notes.join(" ")}
            </p>
          )}
        </div>
        <div className="px-5 pt-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          <SelectInput
            label="Design"
            value={templateId}
            onChange={(e) => choose(e.target.value)}
            options={[...(template ? [] : [{ value: "", label: "As printed before" }]), ...templates.map((t) => ({ value: t.id, label: `${t.name}${t.isDefault ? " (default)" : ""}` }))]}
          />
          <div className="mt-2">
            <DesignPanel design={design} sheet={sheet} onDesign={setDesign} onSheet={setSheet} errors={errors} />
          </div>
          {sheet.paper === "a4" && <NumberField label="Start at label number" unit="for a sheet already begun" value={from} onChange={setFrom} className="mb-4" error={from > cells || from < 1 ? `This sheet has ${cells} labels.` : undefined} />}
          {canSave && (
            <div className="flex flex-wrap gap-2 border-t border-line py-4">
              <button type="button" disabled={!valid} className={secondarySmall} onClick={() => setSaving(true)}>
                <Save className="size-4" aria-hidden="true" />
                Save design
              </button>
              {template && !template.builtIn && <DeleteDesign slug={slug} template={template} onDone={(r) => (setResult(r), r.ok && choose(templates.find((t) => t.builtIn)!.id))} />}
            </div>
          )}
        </div>
        <div className="border-t border-line p-5">
          <p className="flex items-baseline justify-between gap-3" role="status">
            <span className="text-xl font-bold text-ink tabular-nums">{plural(total, "label", "labels")}</span>
            <span className="text-sm text-muted">{sheet.paper === "a4" ? plural(pages, "sheet", "sheets") : `${design.width} × ${design.height} mm`}</span>
          </p>
          {problem && total > 0 && <p className="mt-2 rounded-xl bg-critical-soft px-3 py-2 text-sm text-critical">{problem}</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" disabled={!total || Boolean(problem) || Boolean(busy)} onClick={() => go("pdf")} className={cn(secondarySmall, "h-12")}>
              {busy === "pdf" ? <LatticeLoader className="size-4" /> : <FileDown className="size-4" aria-hidden="true" />}
              Save PDF
            </button>
            <button type="button" disabled={!total || Boolean(problem) || Boolean(busy)} onClick={() => go("print")} className={cn(primarySmall, "h-12")}>
              {busy === "print" ? <LatticeLoader className="size-4" /> : <Printer className="size-4" aria-hidden="true" />}
              Print
            </button>
          </div>
          <Notice result={result} className="mt-3" />
          <p className="mt-3 text-xs text-muted">In the print window choose your label printer, the paper size {sheet.paper === "a4" ? "A4" : `${design.width} × ${design.height} mm`}, no margins, and scale 100%. Printing does not change stock.</p>
          <p className="mt-2 text-xs text-muted">These labels are for your shop. They do not replace the maker&apos;s details that packaging rules require on the box.</p>
        </div>
      </aside>
      <div ref={host} />
      {saving && (
        <SaveDesign
          slug={slug}
          template={template && !template.builtIn ? template : null}
          design={design}
          sheet={sheet}
          onClose={() => setSaving(false)}
          onSaved={(r) => {
            setSaving(false);
            setResult(r);
            if (r.id) setTemplateId(r.id);
          }}
        />
      )}
    </div>
  );
}

function DeleteDesign({ slug, template, onDone }: { slug: string; template: Template; onDone: (r: BarcodeResult) => void }) {
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onBlur={() => setSure(false)}
      onClick={() => (sure ? start(async () => onDone(await deleteTemplateAction(slug, template.id).catch((): BarcodeResult => ({ ok: false, message: "We couldn't reach the server. Try again." })))) : setSure(true))}
      className={cn(secondarySmall, "text-critical")}
    >
      <Trash2 className="size-4" aria-hidden="true" />
      {sure ? `Delete ${template.name}?` : "Delete design"}
    </button>
  );
}

function SaveDesign({ slug, template, design, sheet, onClose, onSaved }: { slug: string; template: Template | null; design: LabelDesign; sheet: LabelSheet; onClose: () => void; onSaved: (r: BarcodeResult) => void }) {
  const [name, setName] = useState(template?.name ?? "");
  const [isDefault, setDefault] = useState(template?.isDefault ?? false);
  const [replace, setReplace] = useState(Boolean(template));
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Dialog
      open
      onClose={onClose}
      title="Save design"
      size="sm"
      footer={
        <>
          <button type="button" className={secondarySmall} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={pending}
            className={primarySmall}
            onClick={() =>
              start(async () => {
                const r = await saveTemplateAction(slug, { id: replace && template ? template.id : null, name, design, sheet, isDefault }).catch((): BarcodeResult => ({ ok: false, message: "We couldn't reach the server. Try again." }));
                if (r.ok) onSaved(r);
                else setResult(r);
              })
            }
          >
            {pending ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        <TextInput label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} error={result?.fieldErrors?.name} placeholder="Shoe box label" />
        {template && (
          <label className="flex min-h-9 items-center gap-2.5 text-sm text-ink-soft">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="size-4 accent-forest-800" />
            Replace “{template.name}”
          </label>
        )}
        <label className="flex min-h-9 items-center gap-2.5 text-sm text-ink-soft">
          <input type="checkbox" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} className="size-4 accent-forest-800" />
          Start with this design
        </label>
        {result && !result.ok && !result.fieldErrors?.name && <Notice result={result} />}
      </div>
    </Dialog>
  );
}
