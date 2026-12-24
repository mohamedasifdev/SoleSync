import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  onboardingCompleted: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  platformRole: "user" | "super_admin";
};

/**
 * Data access layer: the one place pages read the signed-in user. Verifies
 * the session, loads a narrow view of the user and redirects to /login when
 * there is no valid session. Never returns secrets.
 */
export async function requireUser(callbackPath?: string): Promise<CurrentUser> {
  // Session checks read the clock and cookies: always request-time.
  await connection();
  const session = await auth();
  const loginUrl = callbackPath ? `/login?callbackUrl=${encodeURIComponent(callbackPath)}` : "/login";
  if (!session?.user?.id) redirect(loginUrl);

  await connectDB();
  const user = await User.findById(session.user.id).select("+passwordHash").lean();
  if (!user) redirect(loginUrl);
  // Suspension takes effect on the next request, not only at the next session re-check.
  if (user.status === "suspended") redirect("/auth/error?error=AccountSuspended");

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    image: user.image ?? null,
    onboardingCompleted: user.onboardingCompleted,
    hasPassword: Boolean(user.passwordHash),
    googleLinked: Boolean(user.googleId),
    platformRole: user.platformRole === "super_admin" ? "super_admin" : "user",
  };
}
