"use client";

import { AlertTriangle, CircleCheck, CircleSlash, ImageOff, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { stockState, type StockState } from "@/lib/inventory/constants";
import { productImageUrl } from "@/lib/inventory/images";

/** A modal built on <dialog>: focus is trapped and Escape closes it natively. */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={cn(
        "m-auto max-h-[min(92dvh,56rem)] w-[calc(100%-1.5rem)] overflow-hidden rounded-3xl bg-white p-0 text-ink shadow-[var(--shadow-lift)] backdrop:bg-forest-950/45",
        { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl" }[size],
      )}
    >
      {open && (
        <div className="flex max-h-[min(92dvh,56rem)] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <h2 id={`${id}-title`} className="text-lg font-bold text-ink">
                {title}
              </h2>
              {description && <div className="mt-0.5 text-sm text-muted">{description}</div>}
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="-me-2 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-mint-50 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-mint-50/50 px-5 py-3 sm:px-6">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

const STATE_STYLE: Record<StockState, { label: string; className: string; Icon: typeof CircleCheck }> = {
  ok: { label: "In stock", className: "bg-mint-50 text-forest-800 ring-mint-200", Icon: CircleCheck },
  low: { label: "Low stock", className: "bg-warning-soft text-warning ring-warning/30", Icon: AlertTriangle },
  out: { label: "Out of stock", className: "bg-critical-soft text-critical ring-critical/25", Icon: CircleSlash },
};

/** Stock state as a word and an icon, never colour alone. */
export function StockBadge({ state, label }: { state: StockState; label?: string }) {
  const s = STATE_STYLE[state];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1", s.className)}>
      <s.Icon className="size-3.5" aria-hidden="true" />
      {label ?? s.label}
    </span>
  );
}

export const stateOf = stockState;

/** A colour swatch; a light ring keeps white visible on white. */
export function Swatch({ hex, className }: { hex: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-3.5 shrink-0 rounded-full ring-1 ring-ink/15", !hex && "bg-[repeating-linear-gradient(45deg,#dcebe3_0_3px,#fff_3px_6px)]", className)}
      style={hex ? { backgroundColor: hex } : undefined}
    />
  );
}

/** Product thumbnail from Cloudinary, or a neutral placeholder. */
export function Thumb({ url, alt, size = 48, className }: { url: string | null; alt: string; size?: number; className?: string }) {
  const src = productImageUrl(url, size * 2);
  if (!src) {
    return (
      <span className={cn("flex shrink-0 items-center justify-center rounded-xl bg-mint-50 text-muted ring-1 ring-line", className)} style={{ width: size, height: size }} aria-hidden="true">
        <ImageOff className="size-1/3" />
      </span>
    );
  }
  return <Image src={src} alt={alt} width={size} height={size} unoptimized className={cn("shrink-0 rounded-xl bg-mint-50 object-cover ring-1 ring-line", className)} style={{ width: size, height: size }} />;
}

export function newRequestKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}-${Math.random().toString(36).slice(2, 10)}`;
}
