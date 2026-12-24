"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ImagePlus,
  Loader2,
  Pencil,
  RefreshCw,
  Rocket,
  Trash2,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  completeSetupAction,
  removeLogoAction,
  saveStepAction,
  setStepAction,
  uploadLogoAction,
} from "@/app/actions/onboarding";
import { Field, FormAlert } from "@/components/auth/fields";
import { cn } from "@/lib/cn";
import { DEFAULT_ACCENT, cityLine, formatMobile } from "@/lib/shop/branding";
import {
  BRANCH_MODES,
  BUSINESS_TYPES,
  COUNTRIES,
  CURRENCIES,
  GST_STATUSES,
  INDIAN_STATES,
  LANGUAGES,
  LOGO_ACCEPT,
  LOGO_MAX_BYTES,
  ONBOARDING_STEPS,
  TIMEZONES,
} from "@/lib/shop/constants";
import { STEP_SCHEMAS, fieldErrors, type FieldErrors } from "@/lib/shop/validation";
import type { DraftView } from "@/lib/shop/draft";
import { BillPreview, type BillPreviewData } from "./BillPreview";
import { ShopLogo } from "./ShopLogo";

type FormStep = 1 | 2 | 3 | 4;
type Values = Record<string, string>;
type AllValues = Record<FormStep, Values>;

const STEP_INTRO: Record<number, string> = {
  1: "Tell us about the business. This appears on your bills and invoices.",
  2: "Where customers find you. Used on bills and for your main branch.",
  3: "How your shop looks inside SoleSync and at the top of every bill.",
  4: "Defaults for language, money and time. You can change these later.",
  5: "Check everything once. You can go back and edit any step before creating your workspace.",
};

const ACCENT_PRESETS = ["#0c3427", "#1f4e79", "#7a1f3d", "#9a3412", "#4c1d95", "#0f766e", "#1f2937"];

const selectClass =
  "block h-12 w-full appearance-none rounded-xl bg-white ps-4 pe-10 text-base text-ink ring-1 ring-line transition-[box-shadow] focus:ring-2 focus:ring-mint-500 focus:outline-none aria-invalid:ring-critical";

export function Wizard({ user, draft }: { user: { name: string; email: string }; draft: DraftView }) {
  const [step, setStep] = useState(Math.min(Math.max(draft.step, 1), draft.completedStep + 1, 5));
  const [completed, setCompleted] = useState(draft.completedStep);
  const [values, setValues] = useState<AllValues>(() => ({
    1: { shopName: "", ownerName: user.name, businessEmail: user.email, mobile: "", businessType: "", gstStatus: "", gstin: "", ...draft.business },
    2: { street: "", city: "", district: "", state: "", country: "India", pincode: "", ...draft.address },
    3: { displayName: "", accentColor: "", ...draft.branding },
    4: { language: "en", currency: "INR", timezone: "Asia/Kolkata", upiId: "", branchMode: "single", mainBranchName: "Main branch", ...draft.preferences },
  }));
  const [logoUrl, setLogoUrl] = useState(draft.logoUrl);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [creating, setCreating] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const mounted = useRef(false);

  // Move focus to the new step's heading (not on first load).
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.closest("section")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [step]);

  // After a failed Continue, focus the first invalid field.
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  function set(s: FormStep, key: string, value: string) {
    setValues((all) => {
      const next = { ...all[s], [key]: value };
      if (s === 1 && key === "gstStatus" && value === "unregistered") next.gstin = "";
      return { ...all, [s]: next };
    });
    setErrors((current) => {
      if (!(key in current)) return current;
      const rest = { ...current };
      delete rest[key];
      return rest;
    });
  }

  function goTo(target: number, persist = true) {
    if (target < 1 || target > Math.min(completed + 1, 5)) return;
    // The display name starts as the shop name.
    if (target === 3 && !values[3].displayName) {
      setValues((all) => ({ ...all, 3: { ...all[3], displayName: all[1].shopName.slice(0, 40) } }));
    }
    setErrors({});
    setMessage(null);
    setStep(target);
    if (persist) void setStepAction(target).catch(() => {});
  }

  function submitStep(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (step === 5) return completeSetup();

    const s = step as FormStep;
    const parsed = STEP_SCHEMAS[s].safeParse(values[s]);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      setMessage(null);
      return;
    }
    startTransition(async () => {
      try {
        const result = await saveStepAction(s, values[s]);
        if (!result.ok) {
          setErrors(result.fieldErrors ?? {});
          setMessage(result.message ?? null);
          return;
        }
        setValues((all) => ({ ...all, [s]: { ...all[s], ...result.values } }));
        setCompleted((c) => Math.max(c, s));
        setErrors({});
        setMessage(null);
        if (result.nextStep === 3 && !values[3].displayName) {
          setValues((all) => ({ ...all, 3: { ...all[3], displayName: all[1].shopName.slice(0, 40) } }));
        }
        setStep(result.nextStep);
      } catch {
        setMessage("We couldn't reach the server. Check your connection and try again.");
      }
    });
  }

  function completeSetup() {
    setCreating(true);
    setMessage(null);
    startTransition(async () => {
      try {
        // On success the action redirects to the new workspace.
        const result = await completeSetupAction();
        if (result && !result.ok) {
          setMessage(result.message);
          if (result.step && result.step < 5) setStep(result.step);
          setCreating(false);
        }
      } catch {
        setMessage("We couldn't reach the server. Your answers are saved; try again.");
        setCreating(false);
      }
    });
  }

  const meta = ONBOARDING_STEPS[step - 1];
  const preview: BillPreviewData = {
    displayName: values[3].displayName || values[1].shopName,
    accentColor: values[3].accentColor,
    logoUrl,
    addressLine: [values[2].street, cityLine(values[2].city, values[2].district), values[2].pincode && `${values[2].state} ${values[2].pincode}`]
      .filter(Boolean)
      .join(", "),
    mobile: formatMobile(values[1].mobile),
    gstin: values[1].gstin,
  };

  const bind = (s: FormStep, key: string) => ({
    name: key,
    value: values[s][key] ?? "",
    error: errors[key],
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set(s, key, e.target.value),
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-12">
      <aside className="lg:sticky lg:top-8 lg:self-start">
        <p className="text-sm font-semibold text-mint-600">Shop setup</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink sm:text-3xl">Set up your shop</h1>
        <p className="mt-2 text-sm text-muted">About 3 minutes. Your progress is saved after every step.</p>
        <Stepper current={step} completed={completed} disabled={pending} onSelect={(id) => goTo(id)} />
      </aside>

      <section aria-labelledby="step-title" className="card scroll-mt-6 p-5 sm:p-8 lg:p-10">
        <MobileProgress current={step} />

        <h2 id="step-title" ref={headingRef} tabIndex={-1} className="text-xl font-bold tracking-tight text-ink outline-none sm:text-2xl">
          {meta.title}
        </h2>
        <p className="mt-1 text-sm text-muted sm:text-base">{STEP_INTRO[step]}</p>

        <form ref={formRef} onSubmit={submitStep} noValidate className="mt-8">
          {message && (
            <div className="mb-6">
              <FormAlert tone="error">{message}</FormAlert>
            </div>
          )}

          {step === 1 && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Shop name" autoComplete="organization" placeholder="Sri Murugan Footwear" className="sm:col-span-2" {...bind(1, "shopName")} />
              <Field label="Owner name" autoComplete="name" {...bind(1, "ownerName")} />
              <Field label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" hint="10-digit Indian mobile" {...bind(1, "mobile")} />
              <Field label="Business email" type="email" autoComplete="email" className="sm:col-span-2" {...bind(1, "businessEmail")} />
              <RadioCards
                legend="Business type"
                className="sm:col-span-2"
                options={BUSINESS_TYPES}
                {...bind(1, "businessType")}
              />
              <Select label="GST registration" options={GST_STATUSES} placeholder="Choose status" {...bind(1, "gstStatus")} />
              {values[1].gstStatus !== "unregistered" && (
                <Field
                  label="GSTIN (optional)"
                  autoCapitalize="characters"
                  placeholder="33ABCDE1234F1Z5"
                  maxLength={15}
                  hint="15 characters. Printed on your bills."
                  {...bind(1, "gstin")}
                />
              )}
            </div>
          )}

          {step === 2 && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Street address" autoComplete="street-address" placeholder="12, East Masi Street" className="sm:col-span-2" {...bind(2, "street")} />
              <Field label="City or town" autoComplete="address-level2" {...bind(2, "city")} />
              <Field label="District" {...bind(2, "district")} />
              <Select label="State or union territory" options={INDIAN_STATES.map((s) => ({ value: s, label: s }))} placeholder="Choose state" autoComplete="address-level1" {...bind(2, "state")} />
              <Field label="PIN code" inputMode="numeric" autoComplete="postal-code" maxLength={6} placeholder="625001" {...bind(2, "pincode")} />
              <Select label="Country" options={COUNTRIES} autoComplete="country-name" {...bind(2, "country")} />
            </div>
          )}

          {step === 3 && (
            <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_19rem]">
              <div className="space-y-6">
                <LogoUploader
                  name={preview.displayName}
                  accent={values[3].accentColor}
                  logoUrl={logoUrl}
                  enabled={draft.uploadsEnabled}
                  onChange={setLogoUrl}
                />
                <Field label="Shop display name" hint="Shown in your workspace and on bills. Can be shorter than the registered name." maxLength={40} {...bind(3, "displayName")} />
                <AccentPicker value={values[3].accentColor} error={errors.accentColor} onChange={(v) => set(3, "accentColor", v)} />
              </div>
              <BillPreview data={preview} className="xl:pt-1" />
            </div>
          )}

          {step === 4 && (
            <div className="grid gap-5 sm:grid-cols-2">
              <RadioCards legend="Language" options={LANGUAGES} className="sm:col-span-2" {...bind(4, "language")} />
              <Select label="Currency" options={CURRENCIES} {...bind(4, "currency")} />
              <Select label="Time zone" options={TIMEZONES} {...bind(4, "timezone")} />
              <Field label="UPI ID (optional)" placeholder="shopname@okaxis" autoCapitalize="none" spellCheck={false} hint="Used later for payment QR codes on bills." className="sm:col-span-2" {...bind(4, "upiId")} />
              <RadioCards legend="Branches" options={BRANCH_MODES} className="sm:col-span-2" {...bind(4, "branchMode")} />
              <Field label="Main branch name" hint="Your first branch. It is created with your workspace." className="sm:col-span-2" {...bind(4, "mainBranchName")} />
            </div>
          )}

          {step === 5 && <Review values={values} preview={preview} onEdit={(id) => goTo(id)} disabled={pending} />}

          <div className="mt-10 flex flex-col-reverse gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => goTo(step - 1)}
                disabled={pending}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full px-5 text-base font-semibold text-ink-soft ring-1 ring-line transition-colors hover:bg-mint-50 hover:text-forest-900 disabled:opacity-50"
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
                Previous
              </button>
            ) : (
              <span className="hidden sm:block" />
            )}
            <button
              type="submit"
              disabled={pending}
              aria-disabled={pending}
              className="inline-flex h-12 min-w-44 items-center justify-center gap-2 rounded-full bg-forest-900 px-6 text-base font-semibold text-white transition-[background-color,scale] hover:bg-forest-700 active:scale-98 disabled:cursor-wait disabled:opacity-80"
            >
              {pending ? (
                <>
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                  {creating ? "Creating workspace…" : "Saving…"}
                </>
              ) : step === 5 ? (
                <>
                  <Rocket className="size-5" aria-hidden="true" />
                  Complete setup
                </>
              ) : (
                <>
                  Continue
                  <ArrowRight className="size-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
          <p className="sr-only" role="status" aria-live="polite">
            {pending ? (creating ? "Creating your workspace" : "Saving") : ""}
          </p>
        </form>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

function Stepper({ current, completed, disabled, onSelect }: { current: number; completed: number; disabled: boolean; onSelect: (id: number) => void }) {
  return (
    <nav aria-label="Setup steps" className="mt-8 hidden lg:block">
      <ol className="relative space-y-1">
        {ONBOARDING_STEPS.map((s, i) => {
          const done = s.id <= completed && s.id !== current;
          const active = s.id === current;
          const reachable = s.id <= completed + 1;
          return (
            <li key={s.id} className="relative">
              {i < ONBOARDING_STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className={cn("absolute top-11 left-[1.4rem] h-[calc(100%-2rem)] w-px", s.id <= completed ? "bg-mint-500" : "bg-line")}
                />
              )}
              <button
                type="button"
                onClick={() => onSelect(s.id)}
                disabled={!reachable || disabled || active}
                aria-current={active ? "step" : undefined}
                className={cn(
                  "group flex w-full items-center gap-3 rounded-2xl p-2 text-left transition-colors",
                  reachable && !active && "hover:bg-white/70",
                  active && "bg-white shadow-[var(--shadow-card)]",
                )}
              >
                <span
                  className={cn(
                    "relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ring-4 ring-canvas transition-colors",
                    active && "bg-forest-900 text-white",
                    done && "bg-mint-500 text-forest-950",
                    !active && !done && "bg-white text-muted ring-1 ring-line",
                  )}
                >
                  {done ? <Check className="size-4" aria-hidden="true" /> : s.id}
                </span>
                <span className="min-w-0">
                  <span className={cn("block text-sm font-semibold", active ? "text-ink" : reachable ? "text-ink-soft" : "text-muted")}>{s.short}</span>
                  <span className="block text-xs text-muted">{done ? "Done" : active ? "In progress" : reachable ? "Next" : "Not started"}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function MobileProgress({ current }: { current: number }) {
  return (
    <div className="mb-6 lg:hidden">
      <p className="text-xs font-semibold tracking-wide text-mint-600 uppercase">
        Step {current} of {ONBOARDING_STEPS.length}
      </p>
      <div
        className="mt-2 grid grid-cols-5 gap-1.5"
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={1}
        aria-valuemax={ONBOARDING_STEPS.length}
        aria-valuenow={current}
      >
        {ONBOARDING_STEPS.map((s) => (
          <span key={s.id} className={cn("h-1.5 rounded-full transition-colors", s.id <= current ? "bg-forest-900" : "bg-line")} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

type Option = { readonly value: string; readonly label: string; readonly hint?: string };

function Select({
  label,
  options,
  placeholder,
  error,
  className,
  ...select
}: Omit<ComponentProps<"select">, "id"> & { label: string; options: readonly Option[]; placeholder?: string; error?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <div className="relative mt-2">
        <select id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} className={selectClass} {...select}>
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
      </div>
      <ErrorText id={`${id}-error`} message={error} />
    </div>
  );
}

function RadioCards({
  legend,
  options,
  name,
  value,
  error,
  onChange,
  className,
}: {
  legend: string;
  options: readonly Option[];
  name: string;
  value: string;
  error?: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <fieldset className={className} aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="text-sm font-semibold text-ink">{legend}</legend>
      <div className={cn("mt-2 grid gap-3", options.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {options.map((o, i) => (
          <label
            key={o.value}
            className={cn(
              "relative flex cursor-pointer items-start gap-3 rounded-xl bg-white p-4 ring-1 ring-line transition-[box-shadow,background-color] hover:bg-mint-50",
              "has-checked:bg-mint-50 has-checked:ring-2 has-checked:ring-forest-900 has-focus-visible:ring-2 has-focus-visible:ring-mint-500",
              error && "ring-critical",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={onChange}
              aria-invalid={error && i === 0 ? true : undefined}
              className="peer mt-0.5 size-4 shrink-0 accent-forest-900"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{o.label}</span>
              {o.hint && <span className="mt-0.5 block text-xs text-muted">{o.hint}</span>}
            </span>
          </label>
        ))}
      </div>
      <ErrorText id={`${id}-error`} message={error} />
    </fieldset>
  );
}

function ErrorText({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-2 text-sm font-medium text-critical">
      {message}
    </p>
  );
}

function AccentPicker({ value, error, onChange }: { value: string; error?: string; onChange: (v: string) => void }) {
  const id = useId();
  const custom = value !== "" && !ACCENT_PRESETS.includes(value);
  return (
    <fieldset aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}>
      <legend className="text-sm font-semibold text-ink">Brand colour (optional)</legend>
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
        Used for your initials logo and highlights. Leave it as SoleSync green if unsure.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        {ACCENT_PRESETS.map((c) => {
          const selected = (value || DEFAULT_ACCENT) === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => onChange(c === DEFAULT_ACCENT ? "" : c)}
              aria-pressed={selected}
              aria-label={c === DEFAULT_ACCENT ? `SoleSync green (default)` : `Colour ${c}`}
              className={cn(
                "flex size-9 items-center justify-center rounded-full ring-offset-2 ring-offset-white transition-[box-shadow,scale] hover:scale-110",
                selected ? "ring-2 ring-ink" : "ring-1 ring-black/10",
              )}
              style={{ backgroundColor: c }}
            >
              {selected && <Check className="size-4 text-white" aria-hidden="true" />}
            </button>
          );
        })}
        <label
          className={cn(
            "relative flex h-9 cursor-pointer items-center gap-2 rounded-full bg-white ps-1 pe-3 text-sm font-medium text-ink-soft ring-offset-2 transition-shadow has-focus-visible:ring-2 has-focus-visible:ring-mint-500",
            custom ? "ring-2 ring-ink" : "ring-1 ring-line",
          )}
        >
          <span className="size-7 rounded-full ring-1 ring-black/10" style={{ background: custom ? value : "conic-gradient(#e11d48,#f59e0b,#16a34a,#2563eb,#9333ea,#e11d48)" }} />
          {custom ? value : "Custom"}
          <input
            type="color"
            value={value || DEFAULT_ACCENT}
            onChange={(e) => onChange(e.target.value)}
            aria-label="Pick a custom colour"
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
      </div>
      <ErrorText id={`${id}-error`} message={error} />
    </fieldset>
  );
}

function LogoUploader({
  name,
  accent,
  logoUrl,
  enabled,
  onChange,
}: {
  name: string;
  accent: string;
  logoUrl: string | null;
  enabled: boolean;
  onChange: (url: string | null) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    // Quick feedback only; the server checks the file's real contents.
    if (!(LOGO_ACCEPT as readonly string[]).includes(file.type)) return setError("Use a PNG, JPG or WebP image.");
    if (file.size > LOGO_MAX_BYTES) return setError("The logo must be 2 MB or smaller.");

    setPreview(URL.createObjectURL(file));
    setBusy("upload");
    try {
      const data = new FormData();
      data.append("logo", file);
      const result = await uploadLogoAction(data);
      if (result.ok) onChange(result.logoUrl);
      else setError(result.message);
    } catch {
      setError("The logo could not be uploaded. Check your connection and try again.");
    } finally {
      setPreview(null);
      setBusy(null);
    }
  }

  async function remove() {
    setError(null);
    setBusy("remove");
    try {
      const result = await removeLogoAction();
      if (result.ok) onChange(null);
      else setError(result.message);
    } catch {
      setError("The logo could not be removed. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const shown = preview ?? logoUrl;
  return (
    <div>
      <p id={`${id}-label`} className="text-sm font-semibold text-ink">
        Shop logo
      </p>
      <div className="mt-2 flex flex-col gap-4 rounded-2xl bg-mint-50/60 p-4 ring-1 ring-line sm:flex-row sm:items-center">
        <div className="relative">
          <ShopLogo name={name} logoUrl={shown} accent={accent} size="xl" />
          {busy === "upload" && (
            <span className="absolute inset-0 flex items-center justify-center rounded-3xl bg-white/70">
              <Loader2 className="size-6 animate-spin text-forest-900" aria-hidden="true" />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {enabled ? (
            <>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => input.current?.click()}
                  disabled={busy !== null}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-forest-900 ring-1 ring-line transition-colors hover:bg-mint-100 disabled:opacity-60"
                >
                  {logoUrl ? <RefreshCw className="size-4" aria-hidden="true" /> : <ImagePlus className="size-4" aria-hidden="true" />}
                  {busy === "upload" ? "Uploading…" : logoUrl ? "Replace logo" : "Upload logo"}
                </button>
                {logoUrl && (
                  <button
                    type="button"
                    onClick={remove}
                    disabled={busy !== null}
                    className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold text-critical transition-colors hover:bg-critical-soft disabled:opacity-60"
                  >
                    {busy === "remove" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Trash2 className="size-4" aria-hidden="true" />}
                    Remove
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs text-muted">PNG, JPG or WebP, up to 2 MB. A square image works best. Without a logo, your initials are used.</p>
              <input
                ref={input}
                type="file"
                accept={LOGO_ACCEPT.join(",")}
                onChange={onFile}
                aria-labelledby={`${id}-label`}
                className="sr-only"
                tabIndex={-1}
              />
            </>
          ) : (
            <p className="text-sm text-ink-soft">
              <span className="font-semibold text-ink">Your initials logo is used for now.</span> Logo upload is not switched on for this server yet;
              you can add a logo once it is.
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm font-medium text-critical">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

const labelOf = (list: readonly Option[], value: string) => list.find((o) => o.value === value)?.label ?? value;

function Review({ values, preview, onEdit, disabled }: { values: AllValues; preview: BillPreviewData; onEdit: (step: number) => void; disabled: boolean }) {
  const b = values[1];
  const a = values[2];
  const br = values[3];
  const p = values[4];
  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="space-y-4">
        <ReviewGroup title="Business" step={1} onEdit={onEdit} disabled={disabled}>
          <Row label="Shop name" value={b.shopName} />
          <Row label="Owner" value={b.ownerName} />
          <Row label="Email" value={b.businessEmail} />
          <Row label="Mobile" value={formatMobile(b.mobile)} />
          <Row label="Business type" value={labelOf(BUSINESS_TYPES, b.businessType)} />
          <Row label="GST" value={labelOf(GST_STATUSES, b.gstStatus)} />
          {b.gstin && <Row label="GSTIN" value={b.gstin} />}
        </ReviewGroup>
        <ReviewGroup title="Address" step={2} onEdit={onEdit} disabled={disabled}>
          <Row label="Street" value={a.street} />
          <Row label="City" value={cityLine(a.city, a.district)} />
          <Row label="State" value={`${a.state} ${a.pincode}`} />
          <Row label="Country" value={a.country} />
        </ReviewGroup>
        <ReviewGroup title="Branding" step={3} onEdit={onEdit} disabled={disabled}>
          <Row label="Display name" value={br.displayName} />
          <Row
            label="Brand colour"
            value={
              <span className="inline-flex items-center gap-2">
                <span className="size-4 rounded-full ring-1 ring-black/10" style={{ backgroundColor: br.accentColor || DEFAULT_ACCENT }} />
                {br.accentColor || "SoleSync green (default)"}
              </span>
            }
          />
          <Row label="Logo" value={preview.logoUrl ? "Uploaded" : "Initials logo"} />
        </ReviewGroup>
        <ReviewGroup title="Preferences" step={4} onEdit={onEdit} disabled={disabled}>
          <Row label="Language" value={labelOf(LANGUAGES, p.language)} />
          <Row label="Currency" value={labelOf(CURRENCIES, p.currency)} />
          <Row label="Time zone" value={labelOf(TIMEZONES, p.timezone)} />
          <Row label="UPI ID" value={p.upiId || "Not added"} />
          <Row label="Branches" value={labelOf(BRANCH_MODES, p.branchMode)} />
          <Row label="Main branch" value={p.mainBranchName} />
        </ReviewGroup>
      </div>
      <div className="space-y-4">
        <BillPreview data={preview} />
        <p className="rounded-2xl bg-mint-50 p-4 text-sm text-forest-800 ring-1 ring-mint-200">
          Completing setup creates your workspace and its first branch, <strong>{p.mainBranchName || "Main branch"}</strong>, with you as the owner.
        </p>
      </div>
    </div>
  );
}

function ReviewGroup({ title, step, onEdit, disabled, children }: { title: string; step: number; onEdit: (step: number) => void; disabled: boolean; children: ReactNode }) {
  return (
    <section className="rounded-2xl ring-1 ring-line" aria-label={title}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h3 className="text-sm font-bold text-ink">{title}</h3>
        <button
          type="button"
          onClick={() => onEdit(step)}
          disabled={disabled}
          className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-forest-800 transition-colors hover:bg-mint-100 disabled:opacity-50"
        >
          <Pencil className="size-3.5" aria-hidden="true" />
          Edit<span className="sr-only"> {title.toLowerCase()}</span>
        </button>
      </div>
      <dl className="divide-y divide-line/70 px-4">{children}</dl>
    </section>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid gap-1 py-2.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium break-words text-ink">{value || "—"}</dd>
    </div>
  );
}
