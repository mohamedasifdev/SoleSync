import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AuthShell, FormSkeleton, authLinkClass } from "@/components/auth/AuthShell";
import { FormAlert } from "@/components/auth/fields";
import { LinkAccountForm } from "@/components/auth/forms";
import { connectDB } from "@/lib/db";
import { findToken } from "@/lib/auth/tokens";
import { first } from "@/lib/search-params";
import { User } from "@/models/User";

export const metadata: Metadata = { title: "Link your Google account", robots: { index: false } };

export default function LinkAccountPage({ searchParams }: PageProps<"/link-account">) {
  return (
    <AuthShell
      title="Link your Google account"
      description="You already have a SoleSync account with this email address. Confirm it is yours to link Google sign-in."
      footer={
        <Link href="/login" className={authLinkClass}>
          Cancel and go to log in
        </Link>
      }
    >
      <Suspense fallback={<FormSkeleton rows={1} />}>
        <LinkContent searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}

async function LinkContent({ searchParams }: { searchParams: PageProps<"/link-account">["searchParams"] }) {
  const token = first((await searchParams).token);
  await connection();
  let email: string | null = null;
  if (token && token.length >= 20 && token.length <= 200) {
    await connectDB();
    const pending = await findToken(token, "link-google");
    if (pending) email = (await User.findById(pending.userId).select("email").lean())?.email ?? null;
  }

  if (!token || !email) {
    return (
      <FormAlert tone="error">
        <p>This link request has expired. Requests last 15 minutes.</p>
        <p className="mt-1">
          <Link href="/login" className={authLinkClass}>
            Try Continue with Google again
          </Link>
        </p>
      </FormAlert>
    );
  }

  return (
    <div className="space-y-6">
      <FormAlert tone="info">
        Google confirmed <span className="font-semibold">{email}</span>. Enter the password for your SoleSync account
        to link them. After that, you can log in with either.
      </FormAlert>
      <LinkAccountForm token={token} />
    </div>
  );
}
