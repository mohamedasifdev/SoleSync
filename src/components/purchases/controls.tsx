"use client";

import { Printer } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, createContext, useCallback, useContext, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import type { PurchaseResult } from "@/app/actions/purchasing";
import { Dialog, newRequestKey } from "@/components/inventory/kit";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { LatticeLoader } from "@/components/ui/LatticeLoader";

const FormSaved = createContext<(() => void) | null>(null);

/**
 * Wraps a form that opens the saved record. Next keeps the previous page
 * mounted while hidden, so a saved form would still hold its values when it is
 * opened again, ready to be recorded twice. Once saved, it starts empty the
 * next time; an unsaved draft is kept.
 */
export function FreshAfterSave({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const saved = useRef(false);
  const markSaved = useCallback(() => {
    saved.current = true;
  }, []);
  useLayoutEffect(
    () => () => {
      if (!saved.current) return;
      saved.current = false;
      setVersion((v) => v + 1);
    },
    [],
  );
  return (
    <FormSaved value={markSaved}>
      <Fragment key={version}>{children}</Fragment>
    </FormSaved>
  );
}

/**
 * Submits a purchase action. The request key stays the same until the change
 * is confirmed saved, so a double click or a retry after a lost connection
 * records it once. Inside FreshAfterSave the key is kept even then, so a click
 * while the saved record is still opening changes nothing.
 */
export function useSubmit(onSaved?: (r: PurchaseResult) => void) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<PurchaseResult | null>(null);
  const [requestKey, setKey] = useState(newRequestKey);
  const markSaved = useContext(FormSaved);
  const submit = (action: (requestKey: string) => Promise<PurchaseResult>) =>
    start(async () => {
      try {
        const r = await action(requestKey);
        setResult(r);
        if (r.ok) {
          if (markSaved) markSaved();
          else setKey(newRequestKey());
          onSaved?.(r);
        }
      } catch {
        setResult({ ok: false, message: "We couldn't reach the server. Check your connection and try again; nothing will be recorded twice." });
      }
    });
  return { pending, result, submit, requestKey, clear: () => setResult(null) };
}

export function SubmitButton({ pending, children, className, disabled, onClick, type = "submit" }: { pending: boolean; children: ReactNode; className?: string; disabled?: boolean; onClick?: () => void; type?: "submit" | "button" }) {
  return (
    <button type={type} onClick={onClick} disabled={pending || disabled} className={cn(primarySmall, "h-11 px-5", className)}>
      {pending && <LatticeLoader className="size-4" />}
      {children}
    </button>
  );
}

export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={secondarySmall}>
      <Printer className="size-4" aria-hidden="true" />
      {label}
    </button>
  );
}

/**
 * A button that asks before it acts, optionally for a reason. The action is
 * a server action already bound to its record.
 */
export function ConfirmAction({
  label,
  title,
  body,
  confirmLabel,
  reason,
  action,
  tone = "secondary",
  icon,
  goTo,
}: {
  label: string;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  reason?: boolean;
  action: (input: { requestKey: string; reason: string }) => Promise<PurchaseResult>;
  tone?: "primary" | "secondary" | "danger";
  icon?: ReactNode;
  /** Where to go once done, for actions that remove the current record. */
  goTo?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [done, setDone] = useState("");
  const { pending, result, submit, clear } = useSubmit((r) => {
    setOpen(false);
    setText("");
    setDone(r.message ?? "");
    if (goTo) router.push(goTo);
  });
  const style = tone === "primary" ? primarySmall : tone === "danger" ? cn(secondarySmall, "text-critical") : secondarySmall;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          clear();
          setOpen(true);
        }}
        className={style}
      >
        {icon}
        {label}
      </button>
      <span role="status" className="sr-only">
        {done}
      </span>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={secondarySmall}>
              Keep as is
            </button>
            <SubmitButton type="button" pending={pending} disabled={reason && text.trim().length < 3} onClick={() => submit((requestKey) => action({ requestKey, reason: text }))} className="h-9">
              {confirmLabel}
            </SubmitButton>
          </>
        }
      >
        <div className="grid gap-3 text-sm text-ink-soft">
          <div>{body}</div>
          {reason && (
            <label className="block font-semibold text-ink">
              Reason
              <input value={text} maxLength={200} onChange={(e) => setText(e.target.value)} className={cn(inputClass, "mt-1.5 font-normal")} />
            </label>
          )}
          {result && !result.ok && <Notice result={result} />}
        </div>
      </Dialog>
    </>
  );
}
