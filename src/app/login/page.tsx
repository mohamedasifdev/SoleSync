import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthShell, FormSkeleton, authLinkClass } from "@/components/auth/AuthShell";
import { FormAlert } from "@/components/auth/fields";
import { LoginForm } from "@/components/auth/forms";
import { GoogleSection } from "@/components/auth/GoogleSection";
import { safeCallbackUrl } from "@/lib/auth/redirects";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Log in", robots: { index: false } };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthShell
      title="Welcome back"
      description="Log in to your SoleSync workspace."
      footer={
        <>
          New to SoleSync?{" "}
          <Link href="/signup" className={authLinkClass}>
            Create an account
          </Link>
        </>
      }
    >
      <Suspense fallback={<FormSkeleton rows={2} />}>
        <LoginContent searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}

const NOTICES: Record<string, string> = {
  verified: "Your email is verified. Log in to continue.",
  reset: "Your password was updated and other sessions were signed out. Log in with your new password.",
  signedOutAll: "You were signed out on every device.",
};

async function LoginContent({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const sp = await searchParams;
  const callbackUrl = safeCallbackUrl(first(sp.callbackUrl));
  const notice =
    first(sp.verified) === "1"
      ? NOTICES.verified
      : first(sp.reset) === "1"
        ? NOTICES.reset
        : first(sp.signedOut) === "all"
          ? NOTICES.signedOutAll
          : null;

  return (
    <div className="space-y-6">
      {notice && <FormAlert tone="success">{notice}</FormAlert>}
      {callbackUrl && !notice && <FormAlert tone="info">Log in to continue to that page.</FormAlert>}
      <GoogleSection callbackUrl={callbackUrl} dividerLabel="or log in with email" />
      <LoginForm callbackUrl={callbackUrl} />
    </div>
  );
}
