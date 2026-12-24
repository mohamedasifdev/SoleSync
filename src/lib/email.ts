import "server-only";
import { Resend } from "resend";
import { TOKEN_LIFETIME_LABEL } from "@/lib/auth/tokens";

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

type Message = { to: string; subject: string; html: string; text: string };

let client: Resend | null = null;

async function send(message: Message) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is not set. See .env.example.");
    }
    // Development fallback: print the email so flows can be tested locally.
    console.info(`\n[email] To: ${message.to}\n[email] Subject: ${message.subject}\n${message.text}\n`);
    return;
  }
  client ??= new Resend(key);
  const { error } = await client.emails.send({
    from: process.env.EMAIL_FROM ?? "SoleSync <onboarding@resend.dev>",
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  });
  if (error) {
    // Development only: keep flows testable when Resend refuses a recipient
    // (in test mode Resend only delivers to the account's own address).
    if (process.env.NODE_ENV !== "production") {
      console.info(`\n[email] Delivery failed (${error.name}): printed instead (development only)\n[email] To: ${message.to}\n[email] Subject: ${message.subject}\n${message.text}\n`);
    }
    throw new Error(`Email delivery failed: ${error.name}`);
  }
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout({ heading, body, action }: { heading: string; body: string[]; action?: { label: string; url: string } }) {
  const paragraphs = body
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#3d4f47">${p}</p>`)
    .join("");
  const button = action
    ? `<p style="margin:24px 0"><a href="${action.url}" style="display:inline-block;background:#0c3427;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 24px;border-radius:999px">${action.label}</a></p>
       <p style="margin:0 0 16px;font-size:13px;line-height:20px;color:#6b7d75">Or paste this link into your browser:<br><span style="word-break:break-all;color:#1a8a5c">${action.url}</span></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#e7f2ec;font-family:'Plus Jakarta Sans',Segoe UI,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:24px;padding:32px">
      <tr><td>
        <p style="margin:0 0 24px;font-size:18px;font-weight:700;color:#0c3427">Sole<span style="color:#1a8a5c">Sync</span></p>
        <h1 style="margin:0 0 16px;font-size:22px;line-height:30px;color:#0c3427">${heading}</h1>
        ${paragraphs}${button}
        <p style="margin:24px 0 0;font-size:12px;line-height:18px;color:#8a9a93">SoleSync · Every Step. Perfectly Synced.</p>
      </td></tr>
    </table>
  </td></tr></table></body></html>`;
}

export async function sendVerificationEmail(to: string, name: string, token: string) {
  const url = `${appUrl()}/verify-email?token=${encodeURIComponent(token)}`;
  const life = TOKEN_LIFETIME_LABEL["verify-email"];
  await send({
    to,
    subject: "Verify your email for SoleSync",
    html: layout({
      heading: `Welcome, ${escapeHtml(name)}`,
      body: [
        "Confirm your email address to finish creating your SoleSync account.",
        `This link expires in ${life} and can be used once.`,
      ],
      action: { label: "Verify email", url },
    }),
    text: `Welcome to SoleSync, ${name}.\n\nConfirm your email address: ${url}\n\nThis link expires in ${life} and can be used once. If you did not sign up, ignore this email.`,
  });
}

export async function sendPasswordResetEmail(to: string, token: string) {
  const url = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
  const life = TOKEN_LIFETIME_LABEL["reset-password"];
  await send({
    to,
    subject: "Reset your SoleSync password",
    html: layout({
      heading: "Reset your password",
      body: [
        "We received a request to reset the password for your SoleSync account.",
        `This link expires in ${life} and can be used once. If you did not ask for this, you can ignore this email. Your password will not change.`,
      ],
      action: { label: "Choose a new password", url },
    }),
    text: `Reset your SoleSync password: ${url}\n\nThis link expires in ${life} and can be used once. If you did not ask for this, ignore this email.`,
  });
}

/** Sent when someone tries to register an address that already has an account. */
export async function sendAccountExistsEmail(to: string) {
  const login = `${appUrl()}/login`;
  const reset = `${appUrl()}/forgot-password`;
  await send({
    to,
    subject: "You already have a SoleSync account",
    html: layout({
      heading: "You already have an account",
      body: [
        "Someone, hopefully you, tried to create a SoleSync account with this email address. An account already exists.",
        `You can <a href="${login}" style="color:#1a8a5c">log in</a>, or <a href="${reset}" style="color:#1a8a5c">reset your password</a> if you have forgotten it.`,
        "If this was not you, no action is needed.",
      ],
    }),
    text: `Someone tried to create a SoleSync account with this email address, but one already exists.\n\nLog in: ${login}\nReset your password: ${reset}\n\nIf this was not you, no action is needed.`,
  });
}

/** Sent after a password change, so an unexpected change is noticed. */
export async function sendPasswordChangedEmail(to: string) {
  const reset = `${appUrl()}/forgot-password`;
  await send({
    to,
    subject: "Your SoleSync password was changed",
    html: layout({
      heading: "Your password was changed",
      body: [
        "The password for your SoleSync account was just changed, and you were signed out on every device.",
        `If this was not you, <a href="${reset}" style="color:#1a8a5c">reset your password</a> right away.`,
      ],
    }),
    text: `The password for your SoleSync account was just changed, and you were signed out on every device.\n\nIf this was not you, reset it now: ${reset}`,
  });
}

export async function sendInvitationEmail(input: {
  to: string;
  shopName: string;
  inviterName: string;
  roleLabel: string;
  branches: string[];
  token: string;
  expiresInDays: number;
}) {
  const url = `${appUrl()}/invite?token=${encodeURIComponent(input.token)}`;
  const shop = escapeHtml(input.shopName);
  const branchText = input.branches.length ? ` at ${input.branches.map(escapeHtml).join(", ")}` : "";
  const body = [
    `${escapeHtml(input.inviterName)} invited you to join <strong>${shop}</strong> on SoleSync as <strong>${escapeHtml(input.roleLabel)}</strong>${branchText}.`,
    `Sign in, or create a SoleSync account, with this email address (${escapeHtml(input.to)}), then accept the invitation. The link works once and expires in ${input.expiresInDays} days.`,
    "If you were not expecting this, you can ignore this email.",
  ];
  await send({
    to: input.to,
    subject: `Join ${input.shopName} on SoleSync`,
    html: layout({ heading: `Join ${shop} on SoleSync`, body, action: { label: "View invitation", url } }),
    text: `${input.inviterName} invited you to join ${input.shopName} on SoleSync as ${input.roleLabel}${input.branches.length ? ` at ${input.branches.join(", ")}` : ""}.\n\nOpen this link to accept (works once, expires in ${input.expiresInDays} days):\n${url}\n\nSign in or create an account with ${input.to}. If you were not expecting this, ignore this email.`,
  });
}

