import { Sparkles } from "lucide-react";
import Link from "next/link";
import { primarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";

/** Shown while the owner has not opened the assistant for this person. */
export function Closed({ slug, state, canManage }: { slug: string; state: "off" | "role"; canManage: boolean }) {
  return (
    <div className="mx-auto grid max-w-lg justify-items-start gap-4 px-6 py-12 sm:py-20">
      <span className="flex size-11 items-center justify-center rounded-2xl bg-mint-100 text-forest-700">
        <Sparkles className="size-5" aria-hidden="true" />
      </span>
      {canManage ? (
        <>
          <h2 className="text-2xl font-bold tracking-tight text-balance text-ink">The assistant is off for your shop</h2>
          <p className="text-ink-soft">It answers questions about your stock, sales and money from your own records, in English, Tamil or Thunglish, and explains how to do things in SoleSync. It can read, never change.</p>
          <p className="text-ink-soft">To answer, it sends the question and the figures it needs to an outside AI service. Turn it on when you agree with that. You also choose who may use it.</p>
          <Link href={`/w/${slug}/assistant/settings`} className={cn(primarySmall, "h-11 px-5")}>
            Open the settings
          </Link>
        </>
      ) : (
        <>
          <h2 className="text-2xl font-bold tracking-tight text-balance text-ink">{state === "off" ? "The assistant is off" : "The assistant is not open for your role"}</h2>
          <p className="text-ink-soft">{state === "off" ? "The shop owner has not turned it on." : "The shop owner decides which roles may use it."} Everything else in SoleSync works as usual.</p>
        </>
      )}
    </div>
  );
}
