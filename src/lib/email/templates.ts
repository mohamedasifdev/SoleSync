import "server-only";

/**
 * Transactional email layout. Deliberately plain: text wordmark (no images),
 * one button, a visible fallback link, inline styles, a single-column table
 * that narrows on phones. Every email is built once as structured content and
 * rendered both as HTML and as plain text, so the two versions match.
 */

export type EmailContent = {
  /** Shown by inboxes next to the subject. */
  preheader: string;
  heading: string;
  /** Paragraphs. HTML-escaped; use {@link strong} for emphasis. */
  paragraphs: Array<string | Rich>;
  action?: { label: string; url: string };
  /** e.g. "This link expires in 1 hour and can be used once." */
  expiry?: string;
  /** Why the reader may safely ignore this, or what to do if it was not them. */
  security: string;
  /** Why this email was sent. */
  reason: string;
};

/** A paragraph mixing plain text and bold parts. */
export type Rich = Array<string | { strong: string }>;
export const strong = (text: string) => ({ strong: text });

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const C = { forest: "#0c3427", mint: "#1a8a5c", ink: "#0f1f18", body: "#3d4f47", muted: "#66776f", line: "#dcebe3", canvas: "#eef6f1", notice: "#f3faf6" };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function richHtml(p: string | Rich) {
  if (typeof p === "string") return escapeHtml(p);
  return p.map((part) => (typeof part === "string" ? escapeHtml(part) : `<strong style="color:${C.ink}">${escapeHtml(part.strong)}</strong>`)).join("");
}

function richText(p: string | Rich) {
  return typeof p === "string" ? p : p.map((part) => (typeof part === "string" ? part : part.strong)).join("");
}

export function renderHtml(c: EmailContent, appUrl: string) {
  const host = appUrl.replace(/^https?:\/\//, "");
  const paragraphs = c.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:${C.body}">${richHtml(p)}</p>`)
    .join("");
  const action = c.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="border-radius:999px;background:${C.forest}">
        <a href="${escapeHtml(c.action.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(c.action.label)}</a>
      </td></tr></table>
      <p style="margin:0 0 16px;font-size:13px;line-height:20px;color:${C.muted}">If the button does not work, copy this link into your browser:<br><a href="${escapeHtml(c.action.url)}" style="color:${C.mint};word-break:break-all">${escapeHtml(c.action.url)}</a></p>`
    : "";
  const expiry = c.expiry ? `<p style="margin:0 0 16px;font-size:13px;line-height:20px;color:${C.muted}">${escapeHtml(c.expiry)}</p>` : "";

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(c.heading)}</title>
<style>
  @media (max-width:600px) { .card { padding:24px 20px !important; border-radius:16px !important; } .outer { padding:16px 8px !important; } h1 { font-size:20px !important; line-height:28px !important; } }
</style>
</head>
<body style="margin:0;padding:0;background:${C.canvas};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.canvas}">
  <tr><td class="outer" align="center" style="padding:32px 16px;font-family:${FONT}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
      <tr><td style="padding:0 8px 16px;font-size:20px;font-weight:700;letter-spacing:-0.2px;color:${C.forest}">Sole<span style="color:#6bc736">Sync</span></td></tr>
      <tr><td class="card" style="background:#ffffff;border-radius:20px;padding:32px;border:1px solid ${C.line}">
        <h1 style="margin:0 0 16px;font-size:22px;line-height:30px;font-weight:700;color:${C.ink}">${escapeHtml(c.heading)}</h1>
        ${paragraphs}${action}${expiry}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px"><tr>
          <td style="background:${C.notice};border-radius:12px;padding:12px 14px;font-size:13px;line-height:20px;color:${C.body}"><strong style="color:${C.ink}">Security note:</strong> ${escapeHtml(c.security)}</td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:20px 8px 0;font-size:12px;line-height:18px;color:${C.muted}">
        ${escapeHtml(c.reason)}<br>
        SoleSync · Retail management for footwear shops · <a href="${escapeHtml(appUrl)}" style="color:${C.muted}">${escapeHtml(host)}</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

export function renderText(c: EmailContent, appUrl: string) {
  const lines = [c.heading, "", ...c.paragraphs.flatMap((p) => [richText(p), ""])];
  if (c.action) lines.push(`${c.action.label}:`, c.action.url, "");
  if (c.expiry) lines.push(c.expiry, "");
  lines.push(`Security note: ${c.security}`, "", "--", c.reason, `SoleSync · ${appUrl}`);
  return lines.join("\n");
}
