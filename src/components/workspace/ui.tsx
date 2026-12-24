"use client";

import { AlertCircle, Check, CheckCircle2, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, useTransition, type ComponentProps, type ReactNode } from "react";
import type { ActionResult } from "@/app/actions/workspace";
import { cn } from "@/lib/cn";
import { ROLE_LABELS, type Role } from "@/lib/rbac/permissions";

/** Runs a server action, tracks pending state and keeps its result for display. */
export function useRunner() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (action: () => Promise<ActionResult>, onSuccess?: (r: ActionResult) => void) =>
    start(async () => {
      try {
        const r = await action();
        setResult(r);
        if (r.ok) onSuccess?.(r);
      } catch {
        setResult({ ok: false, message: "We couldn't reach the server. Check your connection and try again." });
      }
    });
  return { pending, result, run, clear: () => setResult(null) };
}

export function Notice({ result, className }: { result: ActionResult | null; className?: string }) {
  if (!result?.message) return null;
  const Icon = result.ok ? CheckCircle2 : AlertCircle;
  return (
    <p
      role={result.ok ? "status" : "alert"}
      className={cn(
        "flex items-start gap-2 rounded-xl px-3 py-2 text-sm",
        result.ok ? "bg-mint-100 text-forest-800" : "bg-critical-soft text-critical",
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      {result.message}
    </p>
  );
}

const ROLE_TONE: Record<Role, string> = {
  owner: "bg-forest-900 text-white",
  manager: "bg-mint-100 text-forest-800 ring-1 ring-mint-200",
  staff: "bg-white text-ink-soft ring-1 ring-line",
};

export function RoleBadge({ role }: { role: Role }) {
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", ROLE_TONE[role])}>{ROLE_LABELS[role]}</span>;
}

const STATUS_TONE = {
  active: "bg-mint-50 text-forest-800 ring-mint-200",
  pending: "bg-mint-50 text-forest-800 ring-mint-200",
  accepted: "bg-white text-muted ring-line",
  inactive: "bg-warning-soft text-warning ring-warning/30",
  suspended: "bg-warning-soft text-warning ring-warning/30",
  expired: "bg-warning-soft text-warning ring-warning/30",
  revoked: "bg-critical-soft text-critical ring-critical/30",
} as const;

const STATUS_LABEL: Record<keyof typeof STATUS_TONE, string> = {
  active: "Active",
  pending: "Pending",
  accepted: "Accepted",
  inactive: "Inactive",
  suspended: "Deactivated",
  expired: "Expired",
  revoked: "Revoked",
};

/** Status is always shown as a word, never colour alone. */
export function StatusBadge({ status }: { status: keyof typeof STATUS_TONE }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1", STATUS_TONE[status])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {STATUS_LABEL[status]}
    </span>
  );
}

export const smallButton =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50";
export const primarySmall = cn(smallButton, "bg-forest-900 text-white hover:bg-forest-700");
export const secondarySmall = cn(smallButton, "bg-white text-forest-900 ring-1 ring-line hover:bg-mint-50");
export const dangerSmall = cn(smallButton, "text-critical hover:bg-critical-soft");

export const inputClass =
  "block h-11 w-full rounded-xl bg-white px-3.5 text-sm text-ink ring-1 ring-line placeholder:text-muted/70 focus:ring-2 focus:ring-mint-500 focus:outline-none aria-invalid:ring-critical";

export function FieldShell({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; children: (id: string, describedBy?: string) => ReactNode; className?: string }) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <div className="mt-1.5">{children(id, describedBy)}</div>
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-critical">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextInput({ label, error, hint, className, ...input }: Omit<ComponentProps<"input">, "id"> & { label: string; error?: string; hint?: string }) {
  return (
    <FieldShell label={label} error={error} hint={hint} className={className}>
      {(id, describedBy) => <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy} className={inputClass} {...input} />}
    </FieldShell>
  );
}

export function SelectInput({
  label,
  error,
  options,
  className,
  ...select
}: Omit<ComponentProps<"select">, "id"> & { label: string; error?: string; options: readonly { value: string; label: string }[] }) {
  return (
    <FieldShell label={label} error={error} className={className}>
      {(id, describedBy) => (
        <div className="relative">
          <select id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy} className={cn(inputClass, "appearance-none pe-9")} {...select}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        </div>
      )}
    </FieldShell>
  );
}

/** Multi-select of branches as toggle chips (checkboxes underneath). */
export function BranchPicker({
  branches,
  value,
  onChange,
  error,
  legend = "Branches",
  disabled,
}: {
  branches: { id: string; name: string; status?: string }[];
  value: string[];
  onChange: (ids: string[]) => void;
  error?: string;
  legend?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <fieldset aria-describedby={error ? `${id}-error` : undefined} disabled={disabled}>
      <legend className="text-sm font-semibold text-ink">{legend}</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {branches.map((b) => {
          const checked = value.includes(b.id);
          return (
            <label
              key={b.id}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ring-1 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-mint-500",
                checked ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line hover:bg-mint-50",
                error && !checked && "ring-critical",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={checked}
                aria-invalid={error ? true : undefined}
                onChange={(e) => onChange(e.target.checked ? [...value, b.id] : value.filter((v) => v !== b.id))}
              />
              {checked && <Check className="size-3.5" aria-hidden="true" />}
              {b.name}
            </label>
          );
        })}
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-critical">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** A dropdown panel that closes on outside click and Escape. */
export function Popover({ trigger, children, align = "start", label }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: "start" | "end"; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        (ref.current?.querySelector("[data-popover-trigger]") as HTMLElement | null)?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" data-popover-trigger="" aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => setOpen((o) => !o)} className="max-w-full rounded-xl text-left focus-visible:outline-2 focus-visible:outline-mint-500">
        {trigger(open)}
      </button>
      {open && (
        <div id={id} className={cn("absolute top-full z-50 mt-2 w-72 rounded-2xl bg-white p-2 shadow-[var(--shadow-lift)] ring-1 ring-line", align === "end" ? "right-0" : "left-0")}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
