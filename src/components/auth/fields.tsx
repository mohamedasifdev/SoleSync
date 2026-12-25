"use client";

import { AlertCircle, CheckCircle2, Eye, EyeOff, Info } from "lucide-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { cn } from "@/lib/cn";
import { PASSWORD_RULES } from "@/lib/auth/validation";
import { LatticeLoader } from "@/components/ui/LatticeLoader";

const inputClass =
  "block h-12 w-full rounded-xl bg-white px-4 text-base text-ink ring-1 ring-line transition-[box-shadow,background-color] placeholder:text-muted/70 focus:ring-2 focus:ring-mint-500 focus:outline-none aria-invalid:ring-critical aria-invalid:focus:ring-critical disabled:bg-mint-50";

type FieldProps = Omit<ComponentProps<"input">, "id"> & {
  label: string;
  error?: string;
  hint?: ReactNode;
  /** Rendered beside the label, e.g. a "Forgot password?" link. */
  aside?: ReactNode;
};

export function Field({ label, error, hint, aside, className, ...input }: FieldProps) {
  const id = useId();
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold text-ink">
          {label}
        </label>
        {aside}
      </div>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy} className={cn(inputClass, "mt-2")} {...input} />
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-2 text-xs text-muted">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-2 flex items-center gap-1 text-sm font-medium text-critical">
      <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

type PasswordFieldProps = Omit<FieldProps, "type"> & {
  /** Show the live password rules checklist (sign up, reset). */
  showRules?: boolean;
};

export function PasswordField({ label, error, aside, showRules = false, className, onChange, ...input }: PasswordFieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState("");
  const describedBy = [error && `${id}-error`, showRules && `${id}-rules`].filter(Boolean).join(" ") || undefined;

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold text-ink">
          {label}
        </label>
        {aside}
      </div>
      <div className="relative mt-2">
        <input
          id={id}
          type={visible ? "text" : "password"}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(inputClass, "pe-12")}
          onChange={(e) => {
            setValue(e.target.value);
            onChange?.(e);
          }}
          {...input}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          aria-controls={id}
          className="absolute inset-y-0 end-0 flex w-12 items-center justify-center rounded-e-xl text-muted transition-colors hover:text-forest-900 focus-visible:text-forest-900"
        >
          {visible ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
        </button>
      </div>
      {showRules && (
        <ul id={`${id}-rules`} className="mt-2 flex flex-wrap gap-x-4 gap-y-1" aria-label="Password requirements">
          {PASSWORD_RULES.map((rule) => {
            const met = rule.test(value);
            return (
              <li key={rule.id} className={cn("flex items-center gap-1 text-xs", met ? "text-mint-600" : "text-muted")}>
                <CheckCircle2 className={cn("size-3.5", met ? "opacity-100" : "opacity-40")} aria-hidden="true" />
                {rule.label}
                <span className="sr-only">{met ? "(met)" : "(not met)"}</span>
              </li>
            );
          })}
        </ul>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

export function Checkbox({ label, error, className, ...input }: Omit<ComponentProps<"input">, "type" | "id"> & { label: ReactNode; error?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="mt-0.5 size-5 shrink-0 cursor-pointer rounded-md accent-forest-900"
          {...input}
        />
        <label htmlFor={id} className="cursor-pointer text-sm text-ink-soft">
          {label}
        </label>
      </div>
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

export function SubmitButton({ children, pendingLabel, className }: { children: ReactNode; pendingLabel: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      className={cn(
        "relative inline-flex h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-full bg-forest-900 px-6 text-base font-semibold text-white transition-[background-color,scale] duration-300 hover:bg-forest-700 active:scale-98 disabled:cursor-wait disabled:opacity-80",
        className,
      )}
    >
      {pending ? (
        <>
          <LatticeLoader className="size-5" />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function FormAlert({ tone, children }: { tone: "error" | "success" | "info"; children: ReactNode }) {
  const Icon = tone === "error" ? AlertCircle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-3 rounded-2xl px-4 py-3 text-sm",
        tone === "error" && "bg-critical-soft text-critical",
        tone === "success" && "bg-mint-100 text-forest-800",
        tone === "info" && "bg-mint-50 text-forest-800 ring-1 ring-mint-200",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-4 text-xs font-medium text-muted" role="separator">
      <span className="h-px flex-1 bg-forest-900/15" />
      {label}
      <span className="h-px flex-1 bg-forest-900/15" />
    </div>
  );
}
