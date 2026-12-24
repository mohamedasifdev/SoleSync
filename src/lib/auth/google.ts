import "server-only";
import { AuthToken } from "@/models/AuthToken";
import { User } from "@/models/User";
import { connectDB } from "@/lib/db";
import { issueToken } from "./tokens";

type GoogleIdentity = { googleId: string; email: string; name?: string | null; image?: string | null };

/**
 * Decides what a Google sign-in may do. Returns `true` to continue, or a
 * path to redirect to instead.
 *
 * - Google account already linked: sign in.
 * - No SoleSync account for the email: create one (email is verified by Google).
 * - Account exists but its email was never verified: nobody has proven they
 *   own that registration, so Google's verified email wins. Google is
 *   linked, the unproven password is removed and its sessions are revoked.
 *   This blocks "pre-registration" takeovers.
 * - Account exists and is verified: never link silently. The user must
 *   prove they own the SoleSync account by entering its password on
 *   /link-account, within 15 minutes.
 * - The email is linked to a different Google account: refuse.
 */
export async function resolveGoogleSignIn(identity: GoogleIdentity): Promise<true | string> {
  await connectDB();
  const email = identity.email.trim().toLowerCase();

  const linked = await User.findOne({ googleId: identity.googleId });
  if (linked?.status === "suspended") return "/auth/error?error=AccountSuspended";
  if (linked) {
    await User.updateOne({ _id: linked._id }, { lastLoginAt: new Date() });
    return true;
  }

  const existing = await User.findOne({ email });
  if (!existing) {
    await User.create({
      name: identity.name?.trim() || email.split("@")[0],
      email,
      emailVerified: new Date(),
      googleId: identity.googleId,
      image: identity.image ?? null,
      lastLoginAt: new Date(),
    });
    return true;
  }

  if (existing.status === "suspended") return "/auth/error?error=AccountSuspended";
  if (existing.googleId && existing.googleId !== identity.googleId) {
    return "/auth/error?error=AccountConflict";
  }

  if (!existing.emailVerified) {
    await User.updateOne(
      { _id: existing._id },
      {
        $set: {
          googleId: identity.googleId,
          emailVerified: new Date(),
          passwordHash: null,
          image: existing.image ?? identity.image ?? null,
          lastLoginAt: new Date(),
        },
        $inc: { sessionVersion: 1 },
      },
    );
    await AuthToken.deleteMany({ userId: existing._id, type: "verify-email" });
    return true;
  }

  const token = await issueToken(existing._id, "link-google", {
    id: identity.googleId,
    name: identity.name ?? null,
    image: identity.image ?? null,
  });
  return `/link-account?token=${encodeURIComponent(token)}`;
}
