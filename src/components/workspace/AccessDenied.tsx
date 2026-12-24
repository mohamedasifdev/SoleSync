import { ShieldAlert } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";

/** Shown for 403s: the user is signed in but their role does not allow this. */
export function AccessDenied({ inWorkspace = false }: { inWorkspace?: boolean }) {
  return (
    <main id="main" className="flex min-h-[60vh] items-center justify-center px-4 py-16">
      <div className="card max-w-md p-8 text-center sm:p-10">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-warning-soft text-warning">
          <ShieldAlert className="size-7" aria-hidden="true" />
        </span>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-ink">Access denied</h1>
        <p className="mt-3 text-muted">
          {inWorkspace
            ? "Your role in this shop does not include this page. If you need access, ask the shop owner."
            : "You do not have permission to open this page. If your shop was suspended or you think this is a mistake, contact the shop owner or SoleSync support."}
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <ButtonLink href="/workspace">Go to my workspace</ButtonLink>
          <ButtonLink href="/" variant="secondary">
            SoleSync home
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
