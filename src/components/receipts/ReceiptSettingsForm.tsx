"use client";

import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { saveReceiptSettingsAction, type ReceiptResult } from "@/app/actions/receipts";
import { SubmitButton } from "@/components/purchases/controls";
import { FieldShell, Notice, SelectInput, TextInput, inputClass } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { LABELS } from "@/lib/receipts/labels";
import { renderReceipt } from "@/lib/receipts/html";
import { buildReceipt, type QrImage, type SaleSource, type ShopPresentation } from "@/lib/receipts/model";
import { LINK_DAYS, LOGO_SIZES, RECEIPT_ACTIONS, RECEIPT_FORMATS, RECEIPT_LANGUAGES, RECEIPT_TEXT_LIMITS as MAX, type ReceiptSettings } from "@/lib/receipts/settings";
import { PaperPreview } from "./PaperPreview";

type Toggle = { [K in keyof ReceiptSettings]: ReceiptSettings[K] extends boolean ? K : never }[keyof ReceiptSettings];

export function ReceiptSettingsForm({ slug, initial, sample, shop, qr, hasLogo, gst, linksReady }: { slug: string; initial: ReceiptSettings; sample: SaleSource; shop: ShopPresentation; qr: QrImage; hasLogo: boolean; gst: boolean; linksReady: boolean }) {
  const [s, setS] = useState(initial);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ReceiptResult | null>(null);
  const set = (part: Partial<ReceiptSettings>) => {
    setResult(null);
    setS((p) => ({ ...p, ...part }));
  };
  const shown = useDeferredValue(s);
  const html = useMemo(() => renderReceipt(buildReceipt(sample, { settings: shown, shop, qr: shown.showQr ? qr : null }), shown.format), [sample, shown, shop, qr]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      setResult(await saveReceiptSettingsAction(slug, s));
    } catch {
      setResult({ ok: false, message: "We couldn't reach the server. Try again." });
    }
    setPending(false);
  };
  const check = (key: Toggle, label: string, hint?: string, disabled = false) => (
    <label className={cn("flex min-h-11 items-start gap-3 py-2.5", disabled ? "opacity-60" : "cursor-pointer")}>
      <input type="checkbox" checked={s[key]} disabled={disabled} onChange={(e) => set({ [key]: e.target.checked })} className="mt-0.5 size-5 shrink-0 accent-forest-900" />
      <span className="text-sm">
        <span className="font-semibold text-ink">{label}</span>
        {hint && <span className="block text-muted">{hint}</span>}
      </span>
    </label>
  );
  const area = (key: "footer" | "policy", label: string, hint: string) => (
    <FieldShell label={label} hint={hint} error={result?.fieldErrors?.[key]}>
      {(id, describedBy) => <textarea id={id} aria-describedby={describedBy} rows={key === "policy" ? 4 : 2} maxLength={MAX[key]} value={s[key]} onChange={(e) => set({ [key]: e.target.value })} className={cn(inputClass, "h-auto py-2.5")} />}
    </FieldShell>
  );
  const card = "card p-5 sm:p-6";
  const title = "text-base font-bold text-ink";
  return (
    <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <form onSubmit={save} noValidate className="grid min-w-0 grid-cols-1 gap-5">
        <section className={card} aria-labelledby="paper-title">
          <h2 id="paper-title" className={title}>
            Paper and language
          </h2>
          <fieldset className="mt-3">
            <legend className="text-sm font-semibold text-ink">Usual paper</legend>
            <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {RECEIPT_FORMATS.map((f) => (
                <label key={f.value} className="flex cursor-pointer items-start gap-3 rounded-2xl p-3 ring-1 ring-line has-checked:bg-mint-50 has-checked:ring-mint-300">
                  <input type="radio" name="format" checked={s.format === f.value} onChange={() => set({ format: f.value })} className="mt-0.5 size-5 shrink-0 accent-forest-900" />
                  <span className="text-sm">
                    <span className="font-semibold text-ink">{f.label}</span>
                    <span className="block text-muted">{f.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectInput label="Language" options={RECEIPT_LANGUAGES} value={s.language} onChange={(e) => set({ language: e.target.value as ReceiptSettings["language"] })} />
            <SelectInput label="Offered first after a sale" options={RECEIPT_ACTIONS} value={s.action} onChange={(e) => set({ action: e.target.value as ReceiptSettings["action"] })} />
          </div>
          <p className="mt-2 text-xs text-muted">All of these can be changed for a single bill. Nothing is printed or sent until someone taps it.</p>
        </section>
        <section className={card} aria-labelledby="show-title">
          <h2 id="show-title" className={title}>
            What bills show
          </h2>
          <div className="mt-2 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
            {check("showLogo", "Shop logo", hasLogo ? undefined : "The shop has no logo yet.", !hasLogo)}
            <div className="py-1.5">{hasLogo && s.showLogo && <SelectInput label="Logo size" options={LOGO_SIZES} value={s.logoSize} onChange={(e) => set({ logoSize: e.target.value as ReceiptSettings["logoSize"] })} />}</div>
            {check("showContact", "Shop phone and email")}
            {check("showCashier", "Name of the cashier")}
            {check("showCustomer", "Customer's name and mobile", gst ? "Always shown where GST rules need the customer: business customers, and bills of ₹50,000 or more." : undefined)}
            {check("showArticle", "Article number")}
            {check("showSku", "SKU")}
            {check("showSize", "Size and size system")}
            {check("showColour", "Colour")}
          </div>
          <p className="mt-2 text-xs text-muted">{gst ? "The shop's name, address and GSTIN, the bill number and date, HSN codes, taxable value and GST always stay on the bill, because GST rules require them." : "The shop's name and address, the bill number, date and amounts always stay on the bill."}</p>
        </section>
        <section className={card} aria-labelledby="qr-title">
          <h2 id="qr-title" className={title}>
            QR code and customer links
          </h2>
          {check("showQr", "Print a QR code", "Customers scan it to see and download their own bill, without a login.")}
          <SelectInput label="Links work for" options={LINK_DAYS} value={String(s.linkDays)} onChange={(e) => set({ linkDays: Number(e.target.value) })} className="mt-2 max-w-56" />
          <p className="mt-2 text-xs text-muted">Anyone who has the link can open that one bill. This applies to links made from now on.</p>
          {!linksReady && <Notice className="mt-3" result={{ ok: false, message: "Links are not working yet: whoever runs SoleSync must set APP_URL to its public https address. Bills print without a QR code until then." }} />}
        </section>
        <section className={card} aria-labelledby="text-title">
          <h2 id="text-title" className={title}>
            Your own words
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-4">
            <TextInput label="Thank-you message" maxLength={MAX.thanks} value={s.thanks} placeholder={LABELS[s.language].thanks} onChange={(e) => set({ thanks: e.target.value })} error={result?.fieldErrors?.thanks} />
            {area("policy", "Return and exchange policy", "Printed on every bill. Leave it empty to print none.")}
            {area("footer", "Footer", "For example opening hours or a social media name.")}
          </div>
        </section>
        {result && <Notice result={{ ok: result.ok, message: result.message }} />}
        <SubmitButton pending={pending} className="justify-self-start">
          Save invoice settings
        </SubmitButton>
      </form>
      <section aria-labelledby="preview-title" className="min-w-0 lg:sticky lg:top-20">
        <h2 id="preview-title" className={title}>
          Preview
        </h2>
        <p className="mt-0.5 text-sm text-muted">A sample, with your shop&apos;s details as saved. Not a real bill.</p>
        <div className="mt-3 rounded-3xl bg-canvas-deep p-4 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto">
          <PaperPreview srcDoc={html} format={shown.format} title="Preview of a sample bill" />
        </div>
      </section>
    </div>
  );
}
