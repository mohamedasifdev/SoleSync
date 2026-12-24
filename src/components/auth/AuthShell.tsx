import { CheckCircle2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";
import shoe from "../../../public/images/solesync-shoe.png";

const points = ["Billing, stock and sizes in one place", "Works across all your branches", "Free during the beta"];

/** Two-column auth layout: the form on the left, the brand panel on the right (large screens). */
export function AuthShell({ title, description, children, footer }: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(0,0.9fr)]">
      <main id="main" className="flex flex-col px-4 py-8 sm:px-8">
        <Logo />
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-12">
          <h1 className="text-3xl font-bold tracking-tight text-ink">{title}</h1>
          {description && <div className="mt-2 text-base text-muted">{description}</div>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 text-center text-sm text-muted">{footer}</div>}
        </div>
        <p className="text-center text-xs text-muted">
          <Link href="/privacy" className="hover:text-forest-900">Privacy</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/terms" className="hover:text-forest-900">Terms</Link>
        </p>
      </main>

      <aside
        aria-hidden="true"
        className="relative hidden overflow-hidden bg-linear-to-br from-forest-950 via-forest-900 to-forest-700 p-12 lg:flex lg:flex-col lg:justify-between"
      >
        <div className="dot-grid pointer-events-none absolute inset-0 opacity-20 invert" />
        <p className="relative max-w-sm text-3xl font-bold tracking-tight text-white">
          Every Step. <span className="text-mint-400">Perfectly Synced.</span>
        </p>
        <div className="relative mx-auto aspect-[1875/1500] w-full max-w-md">
          <div className="absolute inset-[12%] rounded-full bg-mint-400/20 blur-3xl" />
          <Image src={shoe} alt="" fill sizes="448px" loading="eager" className="animate-float object-contain drop-shadow-[0_30px_30px_rgba(0,0,0,0.35)]" />
        </div>
        <ul className="relative space-y-3">
          {points.map((p) => (
            <li key={p} className="flex items-center gap-3 text-sm text-mint-100/85">
              <CheckCircle2 className="size-4 text-mint-400" />
              {p}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

export const authLinkClass = "font-semibold text-forest-700 underline-offset-4 hover:text-forest-900 hover:underline";

export function FormSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-xl bg-white/70 ring-1 ring-line" />
      ))}
      <div className="h-12 animate-pulse rounded-full bg-forest-900/20" />
    </div>
  );
}
