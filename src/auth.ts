import NextAuth, { CredentialsSignin, type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { connectDB } from "@/lib/db";
import { resolveGoogleSignIn } from "@/lib/auth/google";
import { verifyPassword } from "@/lib/auth/password";
import { loginSchema } from "@/lib/auth/validation";
import { User } from "@/models/User";

/** Generic on purpose: never says whether the email or the password was wrong. */
class InvalidCredentials extends CredentialsSignin {
  code = "invalid_credentials";
}
/** Only raised after the password was verified, so it reveals nothing new. */
class EmailNotVerified extends CredentialsSignin {
  code = "email_not_verified";
}
/** Only raised after the password was verified. */
class AccountSuspended extends CredentialsSignin {
  code = "account_suspended";
}

const DAY = 24 * 60 * 60;
/** "Remember me" keeps a session for 30 days; otherwise it ends after 12 hours. */
export const SESSION_MAX_AGE = { remember: 30 * DAY, standard: 12 * 60 * 60 } as const;
/** How often a session is re-checked against the database (revocation, onboarding). */
const RECHECK_SECONDS = 60;

export const googleEnabled = Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

const config = {
  // Credentials sign-in requires JWT sessions. The JWT is encrypted with
  // AUTH_SECRET and stored in an HTTP-only, SameSite=Lax cookie (Secure and
  // __Secure- prefixed over HTTPS). It carries only ids and flags.
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE.remember },
  // Host trust follows Auth.js defaults: development, Vercel, or AUTH_URL /
  // AUTH_TRUST_HOST set explicitly. Never forced on here.
  pages: {
    signIn: "/login",
    error: "/auth/error",
  },
  providers: [
    ...(googleEnabled ? [Google({ allowDangerousEmailAccountLinking: false })] : []),
    Credentials({
      credentials: { email: {}, password: {}, remember: {} },
      async authorize(raw) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidCredentials();
        const { email, password, remember } = parsed.data;

        await connectDB();
        const user = await User.findOne({ email }).select("+passwordHash");
        const valid = await verifyPassword(password, user?.passwordHash);
        if (!user || !valid) throw new InvalidCredentials();
        if (!user.emailVerified) throw new EmailNotVerified();
        if (user.status === "suspended") throw new AccountSuspended();

        await User.updateOne({ _id: user._id }, { lastLoginAt: new Date() });
        return {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          image: user.image ?? null,
          remember,
        };
      },
    }),
  ],
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return true;
      // Only trust addresses Google itself has verified.
      if (!profile?.email || profile.email_verified !== true) {
        return "/auth/error?error=GoogleEmailUnverified";
      }
      return resolveGoogleSignIn({
        googleId: account.providerAccountId,
        email: profile.email,
        name: profile.name,
        image: typeof profile.picture === "string" ? profile.picture : null,
      });
    },

    async jwt({ token, user, account }) {
      const now = Math.floor(Date.now() / 1000);

      if (user && account) {
        await connectDB();
        const record =
          account.provider === "google"
            ? await User.findOne({ googleId: account.providerAccountId })
            : await User.findById(user.id);
        if (!record || record.status === "suspended") return null;

        const remember = account.provider === "google" ? true : Boolean((user as { remember?: boolean }).remember);
        token.uid = record._id.toString();
        token.name = record.name;
        token.email = record.email;
        token.picture = record.image ?? null;
        token.sv = record.sessionVersion;
        token.onboarded = record.onboardingCompleted;
        token.sessionExpiresAt = now + (remember ? SESSION_MAX_AGE.remember : SESSION_MAX_AGE.standard);
        token.checkedAt = now;
        return token;
      }

      if (!token.uid || !token.sessionExpiresAt || token.sessionExpiresAt <= now) return null;

      // Periodically confirm the account still exists and the session has
      // not been revoked (logout everywhere, password reset).
      if (!token.checkedAt || now - token.checkedAt >= RECHECK_SECONDS) {
        await connectDB();
        const record = await User.findById(token.uid).select("sessionVersion onboardingCompleted name image status").lean();
        if (!record || record.sessionVersion !== token.sv || record.status === "suspended") return null;
        token.onboarded = record.onboardingCompleted;
        token.name = record.name;
        token.picture = record.image ?? null;
        token.checkedAt = now;
      }
      return token;
    },

    session({ session, token }) {
      session.user.id = token.uid as string;
      session.user.onboarded = Boolean(token.onboarded);
      return session;
    },
  },
} satisfies NextAuthConfig;

export const { handlers, auth, signIn, signOut } = NextAuth(config);
