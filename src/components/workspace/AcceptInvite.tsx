"use client";

import { Check } from "lucide-react";
import { acceptInvitationAction } from "@/app/actions/workspace";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, useRunner } from "./ui";

/** Accepting is a POST (server action): opening the link alone never uses it. */
export function AcceptInvite({ token, shopName }: { token: string; shopName: string }) {
  const { pending, result, run } = useRunner();
  return (
    <div className="space-y-4">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => acceptInvitationAction(token))}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-forest-900 px-6 text-base font-semibold text-white transition-colors hover:bg-forest-700 disabled:opacity-80"
      >
        {pending ? <LatticeLoader className="size-5" /> : <Check className="size-5" aria-hidden="true" />}
        {pending ? "Joining…" : `Join ${shopName}`}
      </button>
      <Notice result={result} />
    </div>
  );
}
