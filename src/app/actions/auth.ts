"use server";

import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { auth, googleEnabled, signIn, signOut } from "@/auth";
import { connectDB } from "@/lib/db";
import {
  sendAccountExistsEmail,
  sendGoogleLinkedEmail,
  sendPasswordChangedEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "@/lib/email";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { rateLimit, resetRateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { destinationAfterSignIn, homeFor, safeCallbackUrl } from "@/lib/auth/redirects";
import { consumeToken, findToken, issueToken } from "@/lib/auth/tokens";
import {
  emailOnlySchema,
  fieldErrors,
  linkAccountSchema,
  loginSchema,
  resetPasswordSchema,
  signUpSchema,
  tokenSchema,
  type FieldErrors,
} from "@/lib/auth/validation";
import { AuthToken } from "@/models/AuthToken";
import { User } from "@/models/User";

export type FormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: FieldErrors;
  /** Non-secret values echoed back so fields keep their input after an error. */
  values?: Record<string, string>;
  /** Login only: the account exists and the password was right, but email is unverified. */
  needsVerification?: boolean;
};

const GENERIC_ERROR = "Something went wrong on our side. Please try again in a moment.";

const str = (formData: FormData, key: string) => {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
};

/** Runs work after the response is sent, so its duration cannot hint at whether an account exists. */
/**
 * Runs after the response is sent. Used for emails whose outcome must not
 * change the response (no account enumeration); failures are logged by the
 * email service with safe diagnostics.
 */
function background(task: () => Promise<unknown>) {
  after(async () => {
    try {
      await task();
    } catch (error) {
      console.error("[auth] background task failed", error);
    }
  });
}

// ---------------------------------------------------------------------------
// Sign up
// ---------------------------------------------------------------------------

export async function registerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = { name: str(formData, "name"), email: str(formData, "email"), terms: formData.get("terms") ? "on" : "" };
  const parsed = signUpSchema.safeParse({
    name: values.name,
    email: values.email,
    password: str(formData, "password"),
    confirmPassword: str(formData, "confirmPassword"),
    terms: formData.get("terms") ?? undefined,
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrors(parsed.error), values };
  const { name, email, password } = parsed.data;

  try {
    await connectDB();
    const limit = await rateLimit("signup", email);
    if (!limit.ok) return { status: "error", message: retryMessage(limit.retryAfterSeconds), values };

    // Hash first, on every path, so new and existing emails take the same time.
    const passwordHash = await hashPassword(password);
    const existing = await User.findOne({ email });

    if (existing?.emailVerified) {
      // Do not reveal that the account exists: tell the owner by email instead.
      background(() => sendAccountExistsEmail(email));
    } else {
      // New account, or an unverified registration being retried (the latest
      // details win; nobody has proven ownership of the old ones yet).
      const user =
        existing ??
        new User({ email, name, passwordHash, emailVerified: null });
      user.name = name;
      user.passwordHash = passwordHash;
      await user.save();
      const token = await issueToken(user._id, "verify-email");
      background(() => sendVerificationEmail(email, name, token));
    }
  } catch (error) {
    console.error("[auth] register failed", error);
    return { status: "error", message: GENERIC_ERROR, values };
  }

  redirect(`/verify-email?sent=1&email=${encodeURIComponent(email)}`);
}

// ---------------------------------------------------------------------------
// Log in
// ---------------------------------------------------------------------------

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = { email: str(formData, "email") };
  const parsed = loginSchema.safeParse({
    email: values.email,
    password: str(formData, "password"),
    remember: formData.get("remember") ?? undefined,
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrors(parsed.error), values };
  const { email, password, remember } = parsed.data;
  const callbackUrl = safeCallbackUrl(str(formData, "callbackUrl"));

  let destination: string;
  try {
    await connectDB();
    const limit = await rateLimit("login", email);
    if (!limit.ok) return { status: "error", message: retryMessage(limit.retryAfterSeconds), values };

    await signIn("credentials", { email, password, remember: String(remember), redirect: false });
    await resetRateLimit("login", email);

    // Route by onboarding status; a safe callbackUrl once onboarded (invitation links always).
    const user = await User.findOne({ email }).select("onboardingCompleted").lean();
    const onboarded = Boolean(user?.onboardingCompleted);
    destination = destinationAfterSignIn(onboarded, callbackUrl);
  } catch (error) {
    if (error instanceof AuthError) {
      if (error.type === "CredentialsSignin" && (error as AuthError & { code?: string }).code === "email_not_verified") {
        return {
          status: "error",
          message: "Verify your email address before logging in. Check your inbox for the link.",
          needsVerification: true,
          values,
        };
      }
      if (error.type === "CredentialsSignin" && (error as AuthError & { code?: string }).code === "account_suspended") {
        return { status: "error", message: "This account has been suspended. Contact SoleSync support for help.", values };
      }
      if (error.type === "CredentialsSignin") {
        return {
          status: "error",
          message: "Incorrect email or password. If you signed up with Google, use Continue with Google.",
          values,
        };
      }
    }
    console.error("[auth] login failed", error);
    return { status: "error", message: GENERIC_ERROR, values };
  }

  redirect(destination);
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

export async function googleSignInAction(formData: FormData) {
  if (!googleEnabled) redirect("/auth/error?error=GoogleNotConfigured");
  const callbackUrl = safeCallbackUrl(str(formData, "callbackUrl"));
  await signIn("google", {
    redirectTo: callbackUrl ? `/auth/continue?callbackUrl=${encodeURIComponent(callbackUrl)}` : "/auth/continue",
  });
}

// ---------------------------------------------------------------------------
// Email verification
// ---------------------------------------------------------------------------

export async function resendVerificationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = { email: str(formData, "email") };
  const parsed = emailOnlySchema.safeParse(values);
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrors(parsed.error), values };
  const { email } = parsed.data;

  try {
    await connectDB();
    const limit = await rateLimit("resend-verification", email);
    if (!limit.ok) return { status: "error", message: retryMessage(limit.retryAfterSeconds), values };

    const user = await User.findOne({ email });
    if (user && !user.emailVerified) {
      const token = await issueToken(user._id, "verify-email");
      background(() => sendVerificationEmail(email, user.name, token));
    }
  } catch (error) {
    console.error("[auth] resend verification failed", error);
    return { status: "error", message: GENERIC_ERROR, values };
  }

  // Same answer whether or not the address has an unverified account.
  return {
    status: "success",
    message: "If that address has an account waiting for verification, a new link is on its way.",
    values,
  };
}

/** Confirming is a button press (POST), so link scanners cannot use up the token. */
export async function verifyEmailAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = tokenSchema.safeParse({ token: str(formData, "token") });
  if (!parsed.success) return { status: "error", message: "This verification link is invalid." };

  try {
    await connectDB();
    const limit = await rateLimit("verify-email");
    if (!limit.ok) return { status: "error", message: retryMessage(limit.retryAfterSeconds) };

    const token = await consumeToken(parsed.data.token, "verify-email");
    if (!token) {
      return {
        status: "error",
        message: "This verification link has expired or was already used. Request a new one below.",
      };
    }
    await User.updateOne({ _id: token.userId, emailVerified: null }, { emailVerified: new Date() });
  } catch (error) {
    console.error("[auth] verify email failed", error);
    return { status: "error", message: GENERIC_ERROR };
  }

  redirect("/login?verified=1");
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

export async function forgotPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = { email: str(formData, "email") };
  const parsed = emailOnlySchema.safeParse(values);
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrors(parsed.error), values };
  const { email } = parsed.data;

  try {
    await connectDB();
    const limit = await rateLimit("forgot-password", email);
    if (!limit.ok) return { status: "error", message: retryMessage(limit.retryAfterSeconds), values };

    const user = await User.findOne({ email });
    if (user) {
      const token = await issueToken(user._id, "reset-password");
      background(() => sendPasswordResetEmail(email, token));
    }
  } catch (error) {
    console.error("[auth] forgot password failed", error);
    return { status: "error", message: GENERIC_ERROR, values };
  }

  return {
    status: "success",
    message: "If an account exists for that address, a reset link is on its way. It expires in 1 hour.",
    values,
  };
}

export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = resetPasswordSchema.safeParse({
    token: str(formData, "token"),
    password: str(formData, "password"),
    confirmPassword: str(formData, "confirmPassword"),
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    if (errors.token) return { status: "error", message: errors.token };
    return { status: "error", fieldErrors: errors };
  }

  try {
    await connectDB();
    const limit = await rateLimit("reset-password");
    if (!limit.ok) return { status: "error", message: retryMessage(limit.retryAfterSeconds) };

    const passwordHash = await hashPassword(parsed.data.password);
    const token = await consumeToken(parsed.data.token, "reset-password");
    if (!token) {
      return { status: "error", message: "This reset link has expired or was already used. Request a new one." };
    }

    // The email link proves ownership of the address, so it also verifies it.
    // Bumping sessionVersion signs out every existing session.
    const user = await User.findOneAndUpdate(
      { _id: token.userId },
      { $set: { passwordHash }, $inc: { sessionVersion: 1 } },
      { returnDocument: "after" },
    );
    if (!user) return { status: "error", message: "This reset link is no longer valid." };
    if (!user.emailVerified) await User.updateOne({ _id: user._id }, { emailVerified: new Date() });
    await AuthToken.deleteMany({ userId: user._id, type: { $in: ["reset-password", "verify-email"] } });
    background(() => sendPasswordChangedEmail(user.email));
  } catch (error) {
    console.error("[auth] reset password failed", error);
    return { status: "error", message: GENERIC_ERROR };
  }

  redirect("/login?reset=1");
}

// ---------------------------------------------------------------------------
// Link Google to an existing, verified email account
// ---------------------------------------------------------------------------

const MAX_LINK_ATTEMPTS = 5;

export async function linkAccountAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = linkAccountSchema.safeParse({ token: str(formData, "token"), password: str(formData, "password") });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    if (errors.token) return { status: "error", message: "This link request is invalid. Try Continue with Google again." };
    return { status: "error", fieldErrors: errors };
  }
  const { token: rawToken, password } = parsed.data;

  let destination: string;
  try {
    await connectDB();
    const limit = await rateLimit("link-account");
    if (!limit.ok) return { status: "error", message: retryMessage(limit.retryAfterSeconds) };

    const pending = await findToken(rawToken, "link-google");
    if (!pending?.google?.id) {
      return { status: "error", message: "This link request has expired. Try Continue with Google again." };
    }

    const user = await User.findById(pending.userId).select("+passwordHash");
    if (!user) return { status: "error", message: "This link request is no longer valid." };

    if (!(await verifyPassword(password, user.passwordHash))) {
      const attempts = (pending.attempts ?? 0) + 1;
      if (attempts >= MAX_LINK_ATTEMPTS) {
        await AuthToken.deleteOne({ _id: pending._id });
        return {
          status: "error",
          message: "Too many incorrect attempts. Try Continue with Google again, or reset your password.",
        };
      }
      await AuthToken.updateOne({ _id: pending._id }, { attempts });
      return { status: "error", fieldErrors: { password: "Incorrect password" } };
    }

    const consumed = await consumeToken(rawToken, "link-google");
    if (!consumed?.google?.id) {
      return { status: "error", message: "This link request has expired. Try Continue with Google again." };
    }
    const taken = await User.exists({ googleId: consumed.google.id, _id: { $ne: user._id } });
    if (taken) return { status: "error", message: "That Google account is already linked to another SoleSync account." };

    await User.updateOne(
      { _id: user._id },
      { $set: { googleId: consumed.google.id, image: user.image ?? consumed.google.image ?? null } },
    );
    // Security notification: a new way to sign in was added.
    background(() => sendGoogleLinkedEmail(user.email));
    // The password was just verified, so sign the user in directly.
    await signIn("credentials", { email: user.email, password, remember: "true", redirect: false });
    destination = homeFor(user.onboardingCompleted);
  } catch (error) {
    console.error("[auth] link account failed", error);
    return { status: "error", message: GENERIC_ERROR };
  }

  redirect(destination);
}

// ---------------------------------------------------------------------------
// Log out
// ---------------------------------------------------------------------------

/*
 * Logout clears the session cookie and returns where to go next. The browser
 * then loads that page fresh (LogoutButton), so pages viewed before logout
 * can't be brought back from the app's in-memory history.
 */
export async function logoutAction(): Promise<string> {
  await signOut({ redirect: false });
  return "/";
}

/** Revokes every session for this account, on every device, then signs out here. */
export async function logoutEverywhereAction(): Promise<string> {
  const session = await auth();
  if (session?.user?.id) {
    await connectDB();
    await User.updateOne({ _id: session.user.id }, { $inc: { sessionVersion: 1 } });
  }
  await signOut({ redirect: false });
  return "/login?signedOut=all";
}
