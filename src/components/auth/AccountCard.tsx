import { KeyRound, ShieldCheck } from "lucide-react";
import { logoutEverywhereAction } from "@/app/actions/auth";
import type { CurrentUser } from "@/lib/auth/session";

/** Account summary and session controls for signed-in pages. */
export function AccountCard({ user }: { user: CurrentUser }) {
  return (
    <section aria-labelledby="account-title" className="card p-6">
      <h2 id="account-title" className="text-lg font-bold text-ink">
        Your account
      </h2>
      <dl className="mt-4 space-y-3 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Name</dt>
          <dd className="font-medium text-ink">{user.name}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Email</dt>
          <dd className="truncate font-medium text-ink">{user.email}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Sign-in methods</dt>
          <dd className="flex flex-wrap justify-end gap-2">
            {user.googleLinked && (
              <span className="inline-flex items-center gap-1 rounded-full bg-mint-50 px-2 py-0.5 text-xs font-medium text-forest-800 ring-1 ring-mint-200">
                <ShieldCheck className="size-3.5" aria-hidden="true" /> Google
              </span>
            )}
            {user.hasPassword && (
              <span className="inline-flex items-center gap-1 rounded-full bg-mint-50 px-2 py-0.5 text-xs font-medium text-forest-800 ring-1 ring-mint-200">
                <KeyRound className="size-3.5" aria-hidden="true" /> Password
              </span>
            )}
          </dd>
        </div>
      </dl>
      <form action={logoutEverywhereAction} className="mt-6 border-t border-line pt-4">
        <button type="submit" className="text-sm font-semibold text-critical hover:underline">
          Sign out on all devices
        </button>
      </form>
    </section>
  );
}
