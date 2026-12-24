import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { logoutAction } from "@/app/actions/auth";
import { AuthShell, FormSkeleton, authLinkClass } from "@/components/auth/AuthShell";
import { FormAlert } from "@/components/auth/fields";
import { AcceptInvite } from "@/components/workspace/AcceptInvite";
import { buttonClasses } from "@/components/ui/Button";
import { auth } from "@/auth";
import { connectDB } from "@/lib/db";
import { ROLE_LABELS, ROLE_SUMMARY } from "@/lib/rbac/permissions";
import { previewInvitation } from "@/lib/rbac/team";
import { first } from "@/lib/search-params";
import { User } from "@/models/User";

export const metadata: Metadata = { title: "Invitation", robots: { index: false }, referrer: "no-referrer" };

export default function InvitePage({ searchParams }: PageProps<"/invite">) {
  return (
    <Suspense
      fallback={
        <AuthShell title="Invitation">
          <FormSkeleton rows={2} />
        </AuthShell>
      }
    >
      <Invite searchParams={searchParams} />
    </Suspense>
  );
}

const PROBLEMS = {
  invalid: { title: "Invitation not found", body: "This invitation link is not valid. Check that you copied the whole link from the email." },
  revoked: { title: "Invitation revoked", body: "The shop owner cancelled this invitation. Ask them to send a new one if you still need access." },
  used: { title: "Invitation already used", body: "This invitation has already been accepted. Log in to open the workspace." },
  expired: { title: "Invitation expired", body: "This invitation has expired. Ask the shop owner to resend it." },
  suspended: { title: "Shop unavailable", body: "This shop is currently suspended, so its invitations cannot be accepted." },
} as const;

async function Invite({ searchParams }: Pick<PageProps<"/invite">, "searchParams">) {
  await connection();
  const token = first((await searchParams).token) ?? "";
  await connectDB();
  const invite = await previewInvitation(token);

  if (invite.state !== "pending") {
    const problem = PROBLEMS[invite.state];
    return (
      <AuthShell title={problem.title}>
        <FormAlert tone="error">{problem.body}</FormAlert>
        <Link href="/workspace" className={buttonClasses({ size: "lg" }, "mt-6 w-full")}>
          Go to SoleSync
        </Link>
      </AuthShell>
    );
  }

  const session = await auth();
  const user = session?.user?.id ? await User.findById(session.user.id).select("email").lean() : null;
  const here = `/invite?token=${encodeURIComponent(token)}`;

  const summary = (
    <div className="rounded-2xl bg-mint-50 p-4 text-sm ring-1 ring-mint-200">
      <p className="text-ink">
        <strong>{invite.inviter}</strong> invited <strong>{invite.email}</strong> to join <strong>{invite.shopName}</strong> as{" "}
        <strong>{ROLE_LABELS[invite.role]}</strong>
        {invite.branches.length > 0 && <> at {invite.branches.join(", ")}</>}.
      </p>
      <p className="mt-2 text-forest-800">{ROLE_SUMMARY[invite.role]}</p>
    </div>
  );

  if (!user) {
    return (
      <AuthShell title={`Join ${invite.shopName}`} description="Sign in with the invited email address to accept.">
        {summary}
        <div className="mt-6 space-y-3">
          <Link href={`/login?callbackUrl=${encodeURIComponent(here)}`} className={buttonClasses({ size: "lg" }, "w-full")}>
            Log in to accept
          </Link>
          <p className="text-center text-sm text-muted">
            New to SoleSync?{" "}
            <Link href="/signup" className={authLinkClass}>
              Create an account
            </Link>{" "}
            with {invite.email}, verify it, then open this link again.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (user.email !== invite.email) {
    return (
      <AuthShell title={`Join ${invite.shopName}`}>
        {summary}
        <div className="mt-6">
          <FormAlert tone="error">
            You are signed in as {user.email}. This invitation is for {invite.email}: log out and sign in with that address.
          </FormAlert>
          <form action={logoutAction} className="mt-4">
            <button type="submit" className={buttonClasses({ variant: "secondary", size: "lg" }, "w-full")}>
              Log out
            </button>
          </form>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={`Join ${invite.shopName}`} description={`Signed in as ${user.email}.`}>
      {summary}
      <div className="mt-6">
        <AcceptInvite token={token} shopName={invite.shopName} />
      </div>
    </AuthShell>
  );
}
