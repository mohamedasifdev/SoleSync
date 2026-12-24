import "server-only";
import { TOKEN_LIFETIME_LABEL } from "@/lib/auth/tokens";
import { renderHtml, renderText, strong, type EmailContent } from "./templates";
import { sendEmail, type SendResult } from "./transport";

export { EmailError, emailConfigured, verifyEmailTransport, type SendResult } from "./transport";

/**
 * Base URL for links in emails. Taken from configuration, never from the
 * request's Host header, so a forged host cannot redirect reset links.
 */
export function appUrl() {
  const url = process.env.APP_URL ?? process.env.AUTH_URL;
  if (url) return url.replace(/\/+$/, "");
  if (process.env.NODE_ENV !== "production") return "http://localhost:3000";
  throw new Error("APP_URL is not set. See .env.example.");
}

function send(to: string, subject: string, content: EmailContent): Promise<SendResult> {
  const base = appUrl();
  return sendEmail({ to, subject, html: renderHtml(content, base), text: renderText(content, base) });
}

const ACCOUNT_REASON = "You received this email because of activity on a SoleSync account that uses this address.";

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

/** Sign-up and "resend verification". */
export function sendVerificationEmail(to: string, name: string, token: string) {
  const url = `${appUrl()}/verify-email?token=${encodeURIComponent(token)}`;
  return send(to, "Verify your email address for SoleSync", {
    preheader: "Confirm your email address to finish creating your SoleSync account.",
    heading: `Confirm your email, ${name}`,
    paragraphs: ["Thanks for signing up for SoleSync. Confirm that this is your email address to finish creating your account."],
    action: { label: "Verify email address", url },
    expiry: `This link expires in ${TOKEN_LIFETIME_LABEL["verify-email"]} and can be used once.`,
    security: "If you did not create a SoleSync account, you can ignore this email. No account will be activated.",
    reason: "You received this email because this address was used to sign up for SoleSync.",
  });
}

export function sendPasswordResetEmail(to: string, token: string) {
  const url = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
  return send(to, "Reset your SoleSync password", {
    preheader: "Use this link to choose a new password for your SoleSync account.",
    heading: "Reset your password",
    paragraphs: ["We received a request to reset the password for your SoleSync account. Use the button below to choose a new one."],
    action: { label: "Choose a new password", url },
    expiry: `This link expires in ${TOKEN_LIFETIME_LABEL["reset-password"]} and can be used once.`,
    security: "If you did not ask for a password reset, ignore this email. Your password stays the same, and nobody can change it without this link.",
    reason: ACCOUNT_REASON,
  });
}

/** Sent when someone tries to register an address that already has an account. */
export function sendAccountExistsEmail(to: string) {
  return send(to, "You already have a SoleSync account", {
    preheader: "Someone tried to sign up with this email address, which already has an account.",
    heading: "You already have an account",
    paragraphs: [
      "Someone, hopefully you, tried to create a SoleSync account with this email address. An account with this address already exists, so nothing was changed.",
      "You can log in with your existing account. If you have forgotten your password, use Forgot password on the login page.",
    ],
    action: { label: "Log in to SoleSync", url: `${appUrl()}/login` },
    security: "If this was not you, no action is needed. Your account and password have not changed.",
    reason: ACCOUNT_REASON,
  });
}

/** Security notification after a password change or reset. */
export function sendPasswordChangedEmail(to: string) {
  return send(to, "Your SoleSync password was changed", {
    preheader: "The password for your SoleSync account was just changed.",
    heading: "Your password was changed",
    paragraphs: ["The password for your SoleSync account was just changed. For your security, you were signed out on every device."],
    action: { label: "Reset password", url: `${appUrl()}/forgot-password` },
    security: "If you did not change your password, reset it right away using the button above, and check who has access to your email.",
    reason: ACCOUNT_REASON,
  });
}

/** Security notification after Google sign-in is linked to an existing account. */
export function sendGoogleLinkedEmail(to: string) {
  return send(to, "Google sign-in was added to your SoleSync account", {
    preheader: "You can now sign in to SoleSync with Google.",
    heading: "Google sign-in was added",
    paragraphs: [
      "Your SoleSync account is now linked to your Google account, after the account password was confirmed. You can sign in with Google or with your password.",
    ],
    action: { label: "Open SoleSync", url: `${appUrl()}/login` },
    security: "If you did not do this, reset your password now and sign out on all devices from your account settings.",
    reason: ACCOUNT_REASON,
  });
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------

export function sendInvitationEmail(input: {
  to: string;
  shopName: string;
  inviterName: string;
  roleLabel: string;
  branches: string[];
  token: string;
  expiresInDays: number;
}) {
  const url = `${appUrl()}/invite?token=${encodeURIComponent(input.token)}`;
  const where = input.branches.length ? [" at ", strong(input.branches.join(", "))] : [];
  return send(input.to, `Invitation to join ${input.shopName} on SoleSync`, {
    preheader: `${input.inviterName} invited you to join ${input.shopName} on SoleSync.`,
    heading: `Join ${input.shopName} on SoleSync`,
    paragraphs: [
      [input.inviterName, " invited you to join ", strong(input.shopName), " on SoleSync as ", strong(input.roleLabel), ...where, "."],
      `To accept, sign in to SoleSync, or create an account, with this email address (${input.to}).`,
    ],
    action: { label: "View invitation", url },
    expiry: `This invitation expires in ${input.expiresInDays} days and can be used once.`,
    security: "If you were not expecting this invitation, you can ignore this email. Nobody gets access to your account through it.",
    reason: `You received this email because a ${input.shopName} owner invited this address on SoleSync.`,
  });
}
