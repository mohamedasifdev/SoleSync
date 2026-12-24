// Checks the SMTP settings in .env.local and optionally sends one test email.
//
//   npm run email:check                      verify the connection and login only
//   npm run email:check -- you@example.com   also send a short test email
//
// Prints no secrets: the password is never logged.
import nodemailer from "nodemailer";
import { randomUUID } from "node:crypto";

const host = process.env.SMTP_HOST?.trim();
const port = Number(process.env.SMTP_PORT || 465);
const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE.trim() === "true" : port === 465;
const user = process.env.SMTP_USER?.trim();
const pass = process.env.SMTP_PASS?.replace(/\s+/g, "");
const fromRaw = process.env.EMAIL_FROM?.trim();
const from = fromRaw?.match(/<([^>]+)>/)?.[1] ?? (fromRaw || user);
const to = process.argv[2];

if (!host || !user || !pass) {
  console.error("SMTP_HOST, SMTP_USER and SMTP_PASS must be set in .env.local.");
  process.exit(1);
}

console.log(`SMTP ${host}:${port} ${secure ? "implicit TLS" : "STARTTLS"}, user ${user}, from "SoleSync" <${from}>`);
if (from.toLowerCase() !== user.toLowerCase()) {
  console.warn("Note: EMAIL_FROM differs from SMTP_USER. Gmail only keeps it if it is a verified \"Send mail as\" alias.");
}

const transporter = nodemailer.createTransport({
  host,
  port,
  secure,
  requireTLS: !secure,
  auth: { user, pass },
  tls: { minVersion: "TLSv1.2" },
  connectionTimeout: 15_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
});

try {
  await transporter.verify();
  console.log("Connection and login OK.");
} catch (error) {
  console.error(`Connection failed: ${error.code ?? ""} ${error.responseCode ?? ""} ${error.message}`.trim());
  if (error.code === "EAUTH") {
    console.error("Gmail refused the login. Use a Google App Password (2-Step Verification must be on), not the account password.");
  }
  process.exit(1);
}

if (to) {
  const info = await transporter.sendMail({
    from: { name: "SoleSync", address: from },
    to,
    subject: "SoleSync email test",
    text: "This is a test email from your SoleSync server. If you can read this, email sending works.\n\nSoleSync",
    html: '<p style="font-family:Arial,sans-serif;font-size:15px;color:#111">This is a test email from your SoleSync server. If you can read this, email sending works.</p><p style="font-family:Arial,sans-serif;font-size:13px;color:#666">SoleSync</p>',
    headers: { "Auto-Submitted": "auto-generated", "X-Entity-Ref-ID": randomUUID() },
  });
  if (info.accepted.length === 0) {
    console.error("The server did not accept the recipient.");
    process.exit(1);
  }
  console.log(`Test email accepted by the server (id ${info.messageId}). Check the inbox and the spam folder.`);
}
transporter.close();
