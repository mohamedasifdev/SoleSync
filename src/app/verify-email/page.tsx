import type { Metadata } from "next";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AuthShell, FormSkeleton, authLinkClass } from "@/components/auth/AuthShell";
import { ResendVerificationForm, VerifyEmailConfirmForm } from "@/components/auth/forms";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Verify your email", robots: { index: false } };

export default function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
  return (
    <Suspense
      fallback={
        <AuthShell title="Verify your email">
          <FormSkeleton rows={1} />
        </AuthShell>
      }
    >
      <VerifyEmailContent searchParams={searchParams} />
    </Suspense>
  );
}

async function VerifyEmailContent({ searchParams }: { searchParams: PageProps<"/verify-email">["searchParams"] }) {
  const sp = await searchParams;
  const token = first(sp.token);
  const email = first(sp.email)?.slice(0, 254);
  const backToLogin = (
    <Link href="/login" className={authLinkClass}>
      Back to log in
    </Link>
  );

  // Arrived from the email link: confirm with a button press, so automated
  // link scanners in mail clients cannot use up the single-use token.
  if (token) {
    return (
      <AuthShell title="Confirm your email" description="One click and your SoleSync account is ready." footer={backToLogin}>
        <VerifyEmailConfirmForm token={token} />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Check your inbox"
      description={
        first(sp.sent) === "1" ? (
          <>
            If <span className="font-semibold text-ink">{email ?? "that address"}</span> can be registered, we have sent a
            verification link to it. The link expires in 24 hours.
          </>
        ) : (
          "Enter your email address and we will send you a new verification link."
        )
      }
      footer={backToLogin}
    >
      <div className="space-y-6">
        {first(sp.sent) === "1" && (
          <div className="flex items-start gap-4 rounded-2xl bg-white p-4 ring-1 ring-line">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-forest-900 text-mint-400">
              <MailCheck className="size-5" aria-hidden="true" />
            </span>
            <p className="text-sm text-ink-soft">
              Open the email from SoleSync and select <span className="font-semibold text-ink">Verify email</span>. Not there
              after a few minutes? Check spam, or resend it below.
            </p>
          </div>
        )}
        <ResendVerificationForm defaultEmail={email} />
      </div>
    </AuthShell>
  );
}
