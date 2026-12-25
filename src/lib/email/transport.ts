import "server-only";
import { createHash, randomUUID } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";

/**
 * The one place SoleSync sends email: Nodemailer over authenticated SMTP
 * (Gmail with an App Password by default). Every message goes out from the
 * same address, as multipart text + HTML, over TLS. The sender's name is
 * "SoleSync"; bills sent to customers name the shop too.
 *
 * Credentials come from server-only environment variables and never appear
 * in logs: diagnostics carry an error class, SMTP code and a masked address.
 */

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Shown as the sender's name instead of "SoleSync". The address never changes. */
  fromName?: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  /** The caller keeps its own record of what was sent, so an identical message may go again. */
  allowRepeat?: boolean;
};

/** "sent": accepted by the SMTP server. "printed": development without SMTP, shown in the server console. */
export type SendResult = { status: "sent"; messageId: string } | { status: "printed" };

export type EmailErrorKind = "not_configured" | "auth" | "connection" | "temporary" | "rejected" | "unknown";

export class EmailError extends Error {
  constructor(
    readonly kind: EmailErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "EmailError";
  }
}

type SmtpConfig = { host: string; port: number; secure: boolean; user: string; pass: string; from: string };

const isProduction = () => process.env.NODE_ENV === "production";
const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

/** Accepts "you@example.com" or "Any Name <you@example.com>"; only the address is used. */
function addressOf(value: string | undefined) {
  if (!value) return null;
  const match = /<([^<>]+)>\s*$/.exec(value.trim());
  const address = (match ? match[1] : value).trim().toLowerCase();
  return EMAIL_PATTERN.test(address) ? address : null;
}

function readConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  // Google shows App Passwords in groups of four ("abcd efgh ijkl mnop"); spaces are not part of it.
  const pass = process.env.SMTP_PASS?.replace(/\s+/g, "");
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE.trim().toLowerCase() === "true" : port === 465;
  const from = addressOf(process.env.EMAIL_FROM) ?? addressOf(user);
  if (!from) return null;
  return { host, port, secure, user, pass, from };
}

export function emailConfigured() {
  return readConfig() !== null;
}

let cached: { key: string; transporter: Transporter } | null = null;
let warnedSender = false;

function transporterFor(config: SmtpConfig) {
  const key = `${config.host}:${config.port}:${config.secure}:${config.user}:${createHash("sha256").update(config.pass).digest("hex")}`;
  if (cached?.key === key) return cached.transporter;

  if (!warnedSender && config.from !== config.user.toLowerCase()) {
    warnedSender = true;
    console.warn(
      "[email] EMAIL_FROM differs from SMTP_USER. Gmail only sends from the signed-in account or a verified \"Send mail as\" alias; otherwise it rewrites the sender. Leave EMAIL_FROM empty to use SMTP_USER.",
    );
  }

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    // Port 465: TLS from the first byte. Port 587: STARTTLS, required (never plain text).
    secure: config.secure,
    requireTLS: !config.secure,
    auth: { user: config.user, pass: config.pass },
    tls: { minVersion: "TLSv1.2", servername: config.host },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
  cached = { key, transporter };
  return transporter;
}

/** "kavya@gmail.com" -> "ka***@gmail.com" for logs. */
export function maskAddress(address: string) {
  const [local, domain] = address.split("@");
  if (!domain) return "***";
  return `${local.slice(0, 2)}***@${domain}`;
}

function classify(error: unknown): EmailError {
  const e = error as { code?: string; responseCode?: number };
  const code = e?.code ?? "";
  const status = e?.responseCode ?? 0;
  if (code === "EAUTH" || status === 535 || status === 534) {
    return new EmailError("auth", "The email server rejected the sign-in. Check SMTP_USER and the App Password.");
  }
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED", "ECONNRESET", "ETLS", "EPROTOCOL"].includes(code)) {
    return new EmailError("connection", "Could not connect to the email server.");
  }
  // Before EENVELOPE, which Nodemailer also uses when a recipient is only refused for now.
  if (status >= 400 && status < 500) {
    // Gmail answers 421/450/451/454 when it is busy or a sending limit is reached.
    return new EmailError("temporary", "The email server is temporarily refusing messages.");
  }
  if (code === "EENVELOPE" || (status >= 550 && status < 560)) {
    return new EmailError("rejected", "The email server refused the recipient address.");
  }
  return new EmailError("unknown", "The email could not be sent.");
}

// A message identical to one sent moments ago (same recipient, subject and
// body, so the same link) is not sent twice, e.g. on a retried request.
const recent = new Map<string, { at: number; result: Promise<SendResult> }>();
const DUPLICATE_WINDOW_MS = 60_000;

function fingerprint(message: EmailMessage) {
  return createHash("sha256").update(`${message.to.toLowerCase()}\n${message.subject}\n${message.text}`).digest("hex");
}

export async function sendEmail(message: EmailMessage): Promise<SendResult> {
  const now = Date.now();
  for (const [key, entry] of recent) if (now - entry.at > DUPLICATE_WINDOW_MS) recent.delete(key);

  const key = fingerprint(message);
  const previous = message.allowRepeat ? undefined : recent.get(key);
  if (previous) {
    console.info(`[email] duplicate suppressed to=${maskAddress(message.to)} subject="${message.subject}"`);
    return previous.result;
  }

  const result = deliver(message);
  recent.set(key, { at: now, result });
  // A failed attempt may be retried right away.
  result.catch(() => recent.delete(key));
  return result;
}

async function deliver(message: EmailMessage): Promise<SendResult> {
  const config = readConfig();
  if (!config) {
    if (isProduction()) {
      console.error("[email] SMTP is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS). See .env.example.");
      throw new EmailError("not_configured", "Email is not configured on this server.");
    }
    // Development fallback: show the email so flows can be tested locally. Not a delivery.
    console.info(`\n[email] SMTP not configured: printed instead of sent (development only)\n[email] To: ${message.to}\n[email] Subject: ${message.subject}\n${message.text}${message.attachments?.map((a) => `\n[email] Attached: ${a.filename} (${a.content.length} bytes)`).join("") ?? ""}\n`);
    return { status: "printed" };
  }

  try {
    const info = await transporterFor(config).sendMail({
      from: { name: message.fromName ?? "SoleSync", address: config.from },
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      ...(message.attachments ? { attachments: message.attachments } : {}),
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      headers: {
        // Automated, transactional mail (RFC 3834): no auto-replies.
        "Auto-Submitted": "auto-generated",
        // Keeps separate emails from being collapsed into one Gmail thread.
        "X-Entity-Ref-ID": randomUUID(),
      },
    });
    if (!info.accepted?.length) throw Object.assign(new Error("No recipient accepted"), { code: "EENVELOPE" });
    console.info(`[email] sent to=${maskAddress(message.to)} subject="${message.subject}" id=${info.messageId}`);
    return { status: "sent", messageId: info.messageId };
  } catch (error) {
    const failure = classify(error);
    const e = error as { code?: string; responseCode?: number; command?: string };
    console.error(
      `[email] send failed kind=${failure.kind} code=${e?.code ?? "-"} smtp=${e?.responseCode ?? "-"} command=${e?.command ?? "-"} to=${maskAddress(message.to)} subject="${message.subject}"`,
    );
    if (!isProduction()) {
      console.info(`[email] Development only, the undelivered email:\n${message.text}\n`);
    }
    throw failure;
  }
}

/** Checks the SMTP connection and sign-in without sending anything. */
export async function verifyEmailTransport(): Promise<{ ok: true } | { ok: false; kind: EmailErrorKind; message: string }> {
  const config = readConfig();
  if (!config) return { ok: false, kind: "not_configured", message: "SMTP_HOST, SMTP_USER and SMTP_PASS must be set." };
  try {
    await transporterFor(config).verify();
    return { ok: true };
  } catch (error) {
    const failure = classify(error);
    return { ok: false, kind: failure.kind, message: failure.message };
  }
}
