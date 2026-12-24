import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AuthShell, FormSkeleton, authLinkClass } from "@/components/auth/AuthShell";
import { FormAlert } from "@/components/auth/fields";
import { ResetPasswordForm } from "@/components/auth/forms";
import { connectDB } from "@/lib/db";
import { findToken } from "@/lib/auth/tokens";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "Reset password", robots: { index: false } };

export default function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  return (
    <AuthShell
      title="Choose a new password"
      description="Your new password will sign you out on every other device."
      footer={
        <Link href="/login" className={authLinkClass}>
          Back to log in
        </Link>
      }
    >
      <Suspense fallback={<FormSkeleton rows={2} />}>
        <ResetContent searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}

async function ResetContent({ searchParams }: { searchParams: PageProps<"/reset-password">["searchParams"] }) {
  const token = first((await searchParams).token);
  await connection();
  // Checked without using it up; the form submission consumes it.
  let valid = false;
  if (token && token.length >= 20 && token.length <= 200) {
    await connectDB();
    valid = Boolean(await findToken(token, "reset-password"));
  }

  if (!token || !valid) {
    return (
      <FormAlert tone="error">
        <p>This reset link is invalid, has expired or was already used.</p>
        <p className="mt-1">
          <Link href="/forgot-password" className={authLinkClass}>
            Request a new reset link
          </Link>
        </p>
      </FormAlert>
    );
  }
  return <ResetPasswordForm token={token} />;
}
