import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthShell, FormSkeleton, authLinkClass } from "@/components/auth/AuthShell";
import { FormAlert } from "@/components/auth/fields";
import { buttonClasses } from "@/components/ui/Button";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Sign-in problem", robots: { index: false } };

// Known codes only: the raw query value is never shown to the user.
const MESSAGES: Record<string, { title: string; body: string }> = {
  AccessDenied: { title: "Access denied", body: "This sign-in was not allowed. Try again, or use another sign-in method." },
  Verification: { title: "Link expired", body: "This sign-in link has expired or was already used." },
  Configuration: { title: "Sign-in is unavailable", body: "We could not complete sign-in because of a server problem. Please try again later." },
  OAuthSignin: { title: "Could not reach Google", body: "We could not start Google sign-in. Please try again." },
  OAuthCallback: { title: "Google sign-in failed", body: "Google sign-in did not complete. Please try again." },
  OAuthCallbackError: { title: "Google sign-in failed", body: "Google sign-in did not complete. Please try again." },
  OAuthAccountNotLinked: { title: "Account already exists", body: "An account with this email already exists. Log in with your password first." },
  AccountConflict: {
    title: "Email linked to another Google account",
    body: "This email address is already linked to a different Google account. Log in with that Google account or with your password.",
  },
  GoogleEmailUnverified: {
    title: "Google email not verified",
    body: "Your Google account's email address is not verified, so we cannot use it to sign you in. Verify it with Google, or sign up with email.",
  },
  GoogleNotConfigured: { title: "Google sign-in unavailable", body: "Google sign-in is not configured on this server yet. Use email and password instead." },
  AccountSuspended: { title: "Account suspended", body: "This account has been suspended and cannot sign in. Contact SoleSync support for help." },
  Default: { title: "Something went wrong", body: "We could not sign you in. Please try again." },
};

export default function AuthErrorPage({ searchParams }: PageProps<"/auth/error">) {
  return (
    <Suspense
      fallback={
        <AuthShell title="Sign-in problem">
          <FormSkeleton rows={1} />
        </AuthShell>
      }
    >
      <ErrorContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ErrorContent({ searchParams }: { searchParams: PageProps<"/auth/error">["searchParams"] }) {
  const code = first((await searchParams).error) ?? "Default";
  const message = Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : MESSAGES.Default;
  return (
    <AuthShell
      title={message.title}
      footer={
        <>
          Need help?{" "}
          <Link href="/#contact" className={authLinkClass}>
            Contact us
          </Link>
        </>
      }
    >
      <div className="space-y-6">
        <FormAlert tone="error">{message.body}</FormAlert>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link href="/login" className={buttonClasses({ size: "lg" }, "flex-1")}>
            Back to log in
          </Link>
          <Link href="/" className={buttonClasses({ size: "lg", variant: "secondary" }, "flex-1")}>
            Home
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}
